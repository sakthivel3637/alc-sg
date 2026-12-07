import path from 'node:path';
import * as mupdf from 'mupdf';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';

export type ExtractedIcType = 'PINK' | 'BLUE' | 'FIN' | 'PASSPORT';
export type ExtractedPronoun = 'HIS' | 'HER';

export interface IcExtractedData {
  fullName: string;
  nric: string;
  icType: ExtractedIcType;
  pronoun: ExtractedPronoun;
  address: string;
  postalCode: string;
}

export interface IcVerificationResult {
  nricFormatValid: boolean;
  nricChecksumValid: boolean;
  frontBackMatch: boolean | null;
  hasFrontFields: boolean;
  hasBackFields: boolean;
  postalCodeValid: boolean;
  source: 'IMAGE' | 'PDF_TEXT' | 'PDF_OCR';
  warnings: string[];
}

export interface IcOcrResponse {
  extracted: IcExtractedData;
  verification: IcVerificationResult;
  confidence: number;
}

const TESSDATA_CACHE_DIR = path.resolve(process.cwd(), 'tessdata');
let workerPromise: Promise<Worker> | null = null;
let ocrMutex: Promise<void> = Promise.resolve();

async function getOcrWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = createWorker('eng', 1, {
      cachePath: TESSDATA_CACHE_DIR,
    });
  }
  return workerPromise;
}

function runSerializedOcr<T>(task: (worker: Worker) => Promise<T>): Promise<T> {
  const next = ocrMutex.then(async () => {
    const worker = await getOcrWorker();
    return task(worker);
  });
  ocrMutex = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function preprocessImage(
  buffer: Buffer,
  options?: {
    threshold?: number;
    clahe?: boolean;
    rotateDeg?: number;
  }
): Promise<Buffer> {
  // First normalize EXIF orientation, then apply any explicit rotation
  let base = sharp(buffer).rotate();
  if (options?.rotateDeg) {
    base = base.rotate(options.rotateDeg);
  }
  const orientedBuffer = await base.toBuffer();
  const meta = await sharp(orientedBuffer).metadata();
  const width = meta.width ?? 0;

  let pipeline = sharp(orientedBuffer).grayscale();

  if (width > 0 && width < 2200) {
    pipeline = pipeline.resize({
      width: 2200,
      withoutEnlargement: false,
      kernel: sharp.kernel.lanczos3,
    });
  }

  if (options?.clahe) {
    pipeline = pipeline.clahe({ width: 64, height: 64, maxSlope: 3 });
  }

  pipeline = pipeline.normalize().sharpen({ sigma: 1.0 });

  if (typeof options?.threshold === 'number') {
    pipeline = pipeline.threshold(options.threshold);
  }

  return pipeline.withMetadata({ density: 300 }).png().toBuffer();
}

function hasKeyIcMarkers(text: string): boolean {
  return (
    Boolean(extractNric(text)) ||
    /\b(?:IDENTITY\s+CARD|SINGAPORE\s+\d{6}|Residential\s+Address|Date\s+of\s+Birth)\b/i.test(
      text
    )
  );
}

async function recognizeWithBestPass(
  buffer: Buffer,
  rotateDeg?: number
): Promise<{ text: string; confidence: number }> {
  const processed = await preprocessImage(buffer, { rotateDeg });
  const result = await runSerializedOcr((worker) => worker.recognize(processed));
  let best = {
    text: result.data.text || '',
    confidence: Math.round(result.data.confidence || 0),
  };

  // Lighting-resilient CLAHE pass for uneven shadows / glare on camera photos
  if (best.confidence < 65 || !hasKeyIcMarkers(best.text)) {
    const claheBuf = await preprocessImage(buffer, { clahe: true, rotateDeg });
    const claheRes = await runSerializedOcr((worker) => worker.recognize(claheBuf));
    const claheConf = Math.round(claheRes.data.confidence || 0);
    const claheText = claheRes.data.text || '';
    const claheBetter =
      (hasKeyIcMarkers(claheText) && !hasKeyIcMarkers(best.text)) ||
      (hasKeyIcMarkers(claheText) === hasKeyIcMarkers(best.text) &&
        claheConf > best.confidence);
    if (claheBetter) {
      best = { text: claheText, confidence: claheConf };
    }
  }

  // Fallback binarization for very faded B&W scans
  if (best.confidence < 50 && !hasKeyIcMarkers(best.text)) {
    const binarized = await preprocessImage(buffer, {
      threshold: 140,
      rotateDeg,
    });
    const retry = await runSerializedOcr((worker) =>
      worker.recognize(binarized)
    );
    const retryConf = Math.round(retry.data.confidence || 0);
    const retryText = retry.data.text || '';
    if (
      (hasKeyIcMarkers(retryText) && !hasKeyIcMarkers(best.text)) ||
      retryConf > best.confidence
    ) {
      best = { text: retryText, confidence: retryConf };
    }
  }

  return best;
}

async function recognizeBuffer(buffer: Buffer): Promise<{
  text: string;
  confidence: number;
}> {
  let best = await recognizeWithBestPass(buffer);

  // If upright OCR failed to find key IC markers and confidence is low, try rotated orientations
  if (best.confidence < 60 && !hasKeyIcMarkers(best.text)) {
    for (const deg of [180, 90, 270]) {
      const rotated = await recognizeWithBestPass(buffer, deg);
      const isBetter =
        (hasKeyIcMarkers(rotated.text) && !hasKeyIcMarkers(best.text)) ||
        (hasKeyIcMarkers(rotated.text) === hasKeyIcMarkers(best.text) &&
          rotated.confidence > best.confidence);
      if (isBetter) {
        best = rotated;
      }
      if (hasKeyIcMarkers(best.text) && best.confidence >= 60) {
        break;
      }
    }
  }

  return best;
}

function sanitizeNricDigits(rawDigits: string): string {
  return rawDigits
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/B/g, '8')
    .replace(/S/g, '5');
}

export function validateSingaporeNricChecksum(nric: string): boolean {
  const upper = nric.trim().toUpperCase();
  if (!/^[STFGM]\d{7}[A-Z]$/.test(upper)) return false;

  const prefix = upper[0];
  const digits = upper.slice(1, 8).split('').map(Number);
  const checkChar = upper[8];
  const weights = [2, 7, 6, 5, 4, 3, 2];

  let sum = digits.reduce((acc, d, idx) => acc + d * weights[idx], 0);
  if (prefix === 'T' || prefix === 'G') sum += 4;
  else if (prefix === 'M') sum += 3;

  const remainder = sum % 11;
  const stTable = ['J', 'Z', 'I', 'H', 'G', 'F', 'E', 'D', 'C', 'B', 'A'];
  const fgTable = ['X', 'W', 'U', 'T', 'R', 'Q', 'P', 'N', 'M', 'L', 'K'];
  const mTable = ['K', 'L', 'J', 'N', 'P', 'Q', 'R', 'T', 'U', 'W', 'X'];

  if (prefix === 'S' || prefix === 'T') return stTable[remainder] === checkChar;
  if (prefix === 'F' || prefix === 'G') return fgTable[remainder] === checkChar;
  return mTable[remainder] === checkChar;
}

function extractNric(text: string): string {
  // Normalize common OCR misread of 'S' as '§'
  const normalized = text.replace(/§/g, 'S');

  const cleanMatch = normalized.match(/\b([STFGM]\d{7}[A-Z])\b/i);
  if (cleanMatch) return cleanMatch[1].toUpperCase();

  const fuzzyMatch = normalized.match(
    /(?:^|[^A-Z0-9])([STFGM])\s*([0-9OILBS]{7})\s*([A-Z])\b/i
  );
  if (fuzzyMatch) {
    return `${fuzzyMatch[1].toUpperCase()}${sanitizeNricDigits(fuzzyMatch[2])}${fuzzyMatch[3].toUpperCase()}`;
  }

  return '';
}

function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function extractName(frontLines: string[]): string {
  const stopPattern =
    /\b(race|date\s*of\s*birth|dob|sex|gender|nationality|country)\b/i;

  for (let i = 0; i < frontLines.length; i++) {
    const line = frontLines[i];
    const inlineColon = line.match(/\b(?:Full\s+)?Name\s*[:\-]\s*(.+)$/i);
    if (inlineColon && inlineColon[1].trim().length >= 2) {
      return cleanName(inlineColon[1]);
    }
    if (/\b(?:Full\s+)?Name\b/i.test(line)) {
      const collected: string[] = [];
      for (let j = i + 1; j < frontLines.length && j <= i + 2; j++) {
        if (stopPattern.test(frontLines[j])) break;
        collected.push(frontLines[j]);
      }
      if (collected.length > 0) {
        const cleaned = cleanName(collected.join(' '));
        if (cleaned.length >= 2) return cleaned;
      }
    }
  }

  // Fallback: when "Name" label is missed, take the line right before "Race"
  const raceIdx = frontLines.findIndex((l) => /\bRace\b/i.test(l));
  if (raceIdx > 0) {
    const candidate = frontLines[raceIdx - 1];
    if (!/IDENTITY\s+CARD|REPUBLIC\s+OF\s+SINGAPORE|\bNAME\b/i.test(candidate)) {
      const cleaned = cleanName(candidate);
      if (cleaned.length >= 3) return cleaned;
    }
  }

  return '';
}

function cleanName(raw: string): string {
  // Strip only leading single-letter/symbol watermark noise (e.g. "A TAN YEE LING A="),
  // preserving real 2-3 letter surnames like TAN, LIM, LEE, NG, ALI.
  const stripped = raw
    .replace(/^[^A-Z]*(?:[A-Z]\s+)+(?=[A-Z]{2,})/i, '')
    .replace(/\s+[A-Z0-9=<>|~_]{1,2}[^A-Z]*$/i, '');

  return stripped
    .replace(/[^a-zA-Z0-9\s\-/'().]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function extractIcType(frontText: string, nric: string): ExtractedIcType {
  if (/^[FGM]/i.test(nric)) return 'FIN';
  if (/PERMANENT\s+RESIDENT/i.test(frontText)) return 'BLUE';
  if (/SINGAPORE\s+CITIZEN|CITIZEN/i.test(frontText)) return 'PINK';
  return 'PINK';
}

function extractPronoun(frontLines: string[]): ExtractedPronoun {
  for (let i = 0; i < frontLines.length; i++) {
    const line = frontLines[i];
    if (/\b(?:Sex|Gender)\b/i.test(line)) {
      const sameLine = line.match(/\b(?:Sex|Gender)\b[^A-Z]*(FEMALE|MALE|F|M)\b/i);
      if (sameLine) {
        return /^F/i.test(sameLine[1]) ? 'HER' : 'HIS';
      }
      const nextLine = frontLines[i + 1] || '';
      const nextMatch = nextLine.match(/\b(F|M|FEMALE|MALE)\b(?:\s|$)/i);
      if (nextMatch) {
        return /^F/i.test(nextMatch[1]) ? 'HER' : 'HIS';
      }
    }
  }
  // Fallback: look for date followed by F or M on the same line
  for (const line of frontLines) {
    const dobSexMatch = line.match(/\b\d{4}\s+(F|M)\b/i);
    if (dobSexMatch) {
      return dobSexMatch[1].toUpperCase() === 'F' ? 'HER' : 'HIS';
    }
  }
  return 'HIS';
}

function cleanAddressLine(line: string): string {
  // If line is a Singapore unit number (#06-123), keep up to the unit number
  const unitMatch = line.match(/(#\d{1,3}-\d{1,5}[A-Z]?)/i);
  if (unitMatch) {
    return unitMatch[1].toUpperCase();
  }

  // Strip trailing watermark noise (lowercase fragments, symbols, or isolated digits after noise)
  const tokens = line.split(/\s+/);
  while (tokens.length > 0) {
    const last = tokens[tokens.length - 1];
    if (/[a-z’'|=~><¢_\\/{}]+/.test(last)) {
      tokens.pop();
      // Also drop an immediately preceding short 2-digit noise token like "77" in "77 fi"
      if (tokens.length > 1 && /^\d{2}$/.test(tokens[tokens.length - 1])) {
        tokens.pop();
      }
    } else {
      break;
    }
  }

  return tokens
    .join(' ')
    .replace(/^[^A-Z0-9#]+/i, '')
    .replace(/[,.\s]+$/, '')
    .trim()
    .toUpperCase();
}

function extractAddressAndPostal(backLines: string[]): {
  address: string;
  postalCode: string;
} {
  let startIdx = backLines.findIndex((l) => /^(?:Residential\s+)?Address\b/i.test(l));
  if (startIdx === -1) {
    startIdx = backLines.findIndex((l) => /\bAddress\b/i.test(l));
  }

  const candidateLines: string[] = [];
  if (startIdx >= 0) {
    const inlineAddr = backLines[startIdx].match(
      /^(?:Residential\s+)?Address\s*[:\-]\s*(.+)$/i
    );
    if (inlineAddr && inlineAddr[1].trim()) {
      candidateLines.push(inlineAddr[1].trim());
    }
    candidateLines.push(...backLines.slice(startIdx + 1));
  } else {
    const sgIdx = backLines.findIndex((l) => /\bSINGAPORE\s+\d{6}\b/i.test(l));
    if (sgIdx === -1) {
      return { address: '', postalCode: '' };
    }
    const sliceStart = Math.max(0, sgIdx - 3);
    candidateLines.push(...backLines.slice(sliceStart, sgIdx + 1));
  }

  const addressParts: string[] = [];
  let postalCode = '';

  for (const line of candidateLines) {
    const sgPostalMatch = line.match(/\bSINGAPORE\s+(\d{6})\b/i);
    if (sgPostalMatch) {
      postalCode = sgPostalMatch[1];
      const beforeSg = line
        .replace(/\bSINGAPORE\s+\d{6}.*$/i, '')
        .replace(/[,.\s]+$/, '')
        .trim();
      if (beforeSg) {
        const cleaned = cleanAddressLine(beforeSg);
        if (cleaned) addressParts.push(cleaned);
      }
      break;
    }

    // Stop if we hit bottom NRIC or barcode artifacts
    if (/^[STFGM]\d{7}[A-Z]$/i.test(line)) break;
    if (/^REPUBLIC OF SINGAPORE/i.test(line)) continue;

    // Standalone 6-digit postal code on its own line
    if (/^\d{6}$/.test(line) && addressParts.length > 0) {
      postalCode = line;
      break;
    }

    if (/[a-zA-Z0-9]/.test(line) && line.length >= 2) {
      const cleaned = cleanAddressLine(line);
      if (cleaned.length >= 2) {
        addressParts.push(cleaned);
      }
    }
  }

  if (!postalCode) {
    const joined = candidateLines.join(' ');
    const fallbackPostal =
      joined.match(/\bSINGAPORE\s+(\d{6})\b/i) || joined.match(/\b(\d{6})\b/);
    if (fallbackPostal) {
      postalCode = fallbackPostal[1];
    }
  }

  return {
    address: addressParts.join(', ').replace(/\s+/g, ' ').trim(),
    postalCode,
  };
}

function scoreFrontPage(text: string): number {
  let score = 0;
  if (/\bIDENTITY\s+CARD/i.test(text)) score += 3;
  if (/\b(?:Full\s+)?Name\b/i.test(text)) score += 2;
  if (/\bDate\s+of\s+Birth\b/i.test(text)) score += 2;
  if (/\bNationality\b|\bSINGAPORE\s+CITIZEN\b|\bPERMANENT\s+RESIDENT\b/i.test(text)) score += 2;
  if (/\bRace\b/i.test(text)) score += 1;
  if (/\bSex\b/i.test(text)) score += 1;
  return score;
}

function scoreBackPage(text: string): number {
  let score = 0;
  if (/\b(?:Residential\s+)?Address\b/i.test(text)) score += 3;
  if (/\bSINGAPORE\s+\d{6}\b/i.test(text)) score += 3;
  if (/#\d{1,3}-\d{1,5}/.test(text)) score += 2;
  return score;
}

function classifyFrontAndBackPages(pageTexts: string[]): {
  frontText: string;
  backText: string;
} {
  if (pageTexts.length === 0) return { frontText: '', backText: '' };
  if (pageTexts.length === 1) {
    return { frontText: pageTexts[0], backText: pageTexts[0] };
  }

  let bestFrontIdx = 0;
  let bestFrontScore = -1;
  for (let i = 0; i < pageTexts.length; i++) {
    const s = scoreFrontPage(pageTexts[i]);
    if (s > bestFrontScore) {
      bestFrontScore = s;
      bestFrontIdx = i;
    }
  }

  let bestBackIdx = bestFrontIdx === 0 ? 1 : 0;
  let bestBackScore = -1;
  for (let i = 0; i < pageTexts.length; i++) {
    if (i === bestFrontIdx) continue;
    const s = scoreBackPage(pageTexts[i]);
    if (s > bestBackScore) {
      bestBackScore = s;
      bestBackIdx = i;
    }
  }

  // If no distinct back page scored > 0, check if front page itself also has back markers
  if (bestBackScore <= 0 && scoreBackPage(pageTexts[bestFrontIdx]) > 0) {
    return {
      frontText: pageTexts[bestFrontIdx],
      backText: pageTexts[bestFrontIdx],
    };
  }

  return {
    frontText: pageTexts[bestFrontIdx],
    backText: pageTexts[bestBackIdx],
  };
}

async function extractFrontCenterName(frontBuffer: Buffer): Promise<string> {
  try {
    const trimmed = await sharp(frontBuffer)
      .rotate()
      .trim({ threshold: 25 })
      .toBuffer();
    const meta = await sharp(trimmed).metadata();
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (w < 200 || h < 120) return '';

    // Only apply the center-name crop if the image is roughly landscape IC proportions
    const aspect = w / h;
    if (aspect < 1.2 || aspect > 2.0) return '';

    const crop = await sharp(trimmed)
      .extract({
        left: Math.round(w * 0.34),
        top: Math.round(h * 0.22),
        width: Math.round(w * 0.36),
        height: Math.round(h * 0.66),
      })
      .toBuffer();

    const res = await recognizeBuffer(crop);
    return extractName(splitLines(res.text));
  } catch {
    return '';
  }
}

function buildIcResult(
  frontText: string,
  backText: string,
  confidence: number,
  source: IcVerificationResult['source'],
  overrideFullName?: string
): IcOcrResponse {
  const frontLines = splitLines(frontText);
  const backLines = splitLines(backText);
  const hasSeparateSides = frontText !== backText && Boolean(backText);

  const frontNric = extractNric(frontText);
  const backNric = hasSeparateSides ? extractNric(backText) : '';
  const nric = frontNric || backNric;

  const parsedName = extractName(frontLines);
  const fullName =
    parsedName.length >= 3
      ? parsedName
      : overrideFullName && overrideFullName.length >= 3
        ? overrideFullName
        : parsedName;
  const icType = extractIcType(frontText, nric);
  const pronoun = extractPronoun(frontLines);
  const { address, postalCode } = backText
    ? extractAddressAndPostal(backLines)
    : { address: '', postalCode: '' };

  const nricFormatValid = /^[STFGM]\d{7}[A-Z]$/.test(nric);
  const nricChecksumValid = nricFormatValid
    ? validateSingaporeNricChecksum(nric)
    : false;
  const frontBackMatch =
    hasSeparateSides && frontNric && backNric
      ? frontNric === backNric
      : null;
  const postalCodeValid = /^\d{6}$/.test(postalCode);

  const hasFrontFields = Boolean(nric || fullName);
  const hasBackFields = Boolean(address || postalCode);

  const warnings: string[] = [];
  if (!hasFrontFields) {
    warnings.push(
      'Could not clearly detect client identification details (Name / NRIC). Please check document clarity.'
    );
  }
  if (!hasBackFields) {
    warnings.push(
      'Could not clearly detect residential address or postal code.'
    );
  }
  if (nric && !nricFormatValid) {
    warnings.push(
      `Extracted NRIC "${nric}" does not match Singapore NRIC/FIN format.`
    );
  } else if (nricFormatValid && !nricChecksumValid) {
    warnings.push(
      `NRIC "${nric}" failed checksum verification — please double-check against the physical card (sample/test cards may also trigger this).`
    );
  }
  if (frontBackMatch === false) {
    warnings.push(
      `Front NRIC (${frontNric}) does not match Back NRIC (${backNric}). Ensure both sides belong to the same client.`
    );
  }
  if (postalCode && !postalCodeValid) {
    warnings.push(`Postal code "${postalCode}" is not a valid 6-digit code.`);
  }

  return {
    extracted: {
      fullName,
      nric,
      icType,
      pronoun,
      address,
      postalCode,
    },
    verification: {
      nricFormatValid,
      nricChecksumValid,
      frontBackMatch,
      hasFrontFields,
      hasBackFields,
      postalCodeValid,
      source,
      warnings,
    },
    confidence,
  };
}

export async function extractSingaporeIc(
  frontBuffer: Buffer,
  backBuffer: Buffer
): Promise<IcOcrResponse> {
  const [frontRes, backRes, centerName] = await Promise.all([
    recognizeBuffer(frontBuffer),
    recognizeBuffer(backBuffer),
    extractFrontCenterName(frontBuffer),
  ]);
  const confidence = Math.round(
    (frontRes.confidence + backRes.confidence) / 2
  );
  return buildIcResult(
    frontRes.text,
    backRes.text,
    confidence,
    'IMAGE',
    centerName
  );
}

export async function extractSingaporeIcFromPdf(
  pdfBuffer: Buffer
): Promise<IcOcrResponse> {
  const doc = mupdf.Document.openDocument(pdfBuffer, 'application/pdf');
  const pageCount = doc.countPages();
  const maxPages = Math.min(pageCount, 3);

  const pageTexts: string[] = [];
  for (let i = 0; i < maxPages; i++) {
    const page = doc.loadPage(i);
    const text = page.toStructuredText('preserve-whitespace').asText();
    pageTexts.push(text || '');
  }

  const combinedText = pageTexts.join('\n');
  const nonWsLength = combinedText.replace(/\s+/g, '').length;

  // Digital text-based PDF
  if (nonWsLength >= 30) {
    const { frontText, backText } = classifyFrontAndBackPages(pageTexts);
    return buildIcResult(frontText, backText, 95, 'PDF_TEXT');
  }

  // Scanned / image-only PDF: render pages to PNG and run Tesseract OCR
  const ocrPages = Math.min(pageCount, 2);
  const pagePngs: Buffer[] = [];
  const ocrResults: Array<{ text: string; confidence: number }> = [];
  for (let i = 0; i < ocrPages; i++) {
    const page = doc.loadPage(i);
    const pixmap = page.toPixmap(
      mupdf.Matrix.scale(2.5, 2.5),
      mupdf.ColorSpace.DeviceRGB,
      false,
      true
    );
    const pngBuffer = Buffer.from(pixmap.asPNG());
    pagePngs.push(pngBuffer);
    ocrResults.push(await recognizeBuffer(pngBuffer));
  }

  const pageTextsList = ocrResults.map((r) => r.text);
  const { frontText, backText } = classifyFrontAndBackPages(pageTextsList);
  const frontPageIdx = pageTextsList.indexOf(frontText);
  const centerName =
    frontPageIdx >= 0 && pagePngs[frontPageIdx]
      ? await extractFrontCenterName(pagePngs[frontPageIdx])
      : '';

  const avgConfidence =
    ocrResults.length > 0
      ? Math.round(
          ocrResults.reduce((sum, r) => sum + r.confidence, 0) /
            ocrResults.length
        )
      : 0;

  return buildIcResult(
    frontText,
    backText,
    avgConfidence,
    'PDF_OCR',
    centerName
  );
}

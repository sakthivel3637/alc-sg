import path from 'node:path';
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
  combinedImageDetected: boolean;
  postalCodeValid: boolean;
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
  options?: { threshold?: number }
): Promise<Buffer> {
  const base = sharp(buffer).rotate();
  const meta = await base.metadata();
  const width = meta.width ?? 0;

  let pipeline = sharp(buffer).rotate().grayscale();

  if (width > 0 && width < 2000) {
    pipeline = pipeline.resize({
      width: 2000,
      withoutEnlargement: false,
      kernel: sharp.kernel.lanczos3,
    });
  }

  pipeline = pipeline.normalize().sharpen({ sigma: 1.0 });

  if (typeof options?.threshold === 'number') {
    pipeline = pipeline.threshold(options.threshold);
  }

  return pipeline.png().toBuffer();
}

async function recognizeBuffer(buffer: Buffer): Promise<{
  text: string;
  confidence: number;
}> {
  const processed = await preprocessImage(buffer);
  const result = await runSerializedOcr((worker) => worker.recognize(processed));
  const text = result.data.text || '';
  const confidence = Math.round(result.data.confidence || 0);

  // If confidence is very low on faded B&W scans, retry with adaptive binarization
  if (confidence < 50) {
    const binarized = await preprocessImage(buffer, { threshold: 145 });
    const retry = await runSerializedOcr((worker) =>
      worker.recognize(binarized)
    );
    if ((retry.data.confidence || 0) > confidence) {
      return {
        text: retry.data.text || '',
        confidence: Math.round(retry.data.confidence || 0),
      };
    }
  }

  return { text, confidence };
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
  const cleanMatch = text.match(/\b([STFGM]\d{7}[A-Z])\b/i);
  if (cleanMatch) return cleanMatch[1].toUpperCase();

  const fuzzyMatch = text.match(
    /\b([STFGM])\s*([0-9OILBS]{7})\s*([A-Z])\b/i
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
    /^(race|date\s*of\s*birth|dob|sex|gender|nationality|country)\b/i;

  for (let i = 0; i < frontLines.length; i++) {
    const line = frontLines[i];
    const inlineMatch = line.match(/^Name\s*[:\-]?\s*(.+)$/i);
    if (inlineMatch && inlineMatch[1].trim().length >= 2) {
      return cleanName(inlineMatch[1]);
    }
    if (/^Name\b/i.test(line)) {
      const collected: string[] = [];
      for (let j = i + 1; j < frontLines.length && j <= i + 3; j++) {
        if (stopPattern.test(frontLines[j])) break;
        collected.push(frontLines[j]);
      }
      if (collected.length > 0) {
        return cleanName(collected.join(' '));
      }
    }
  }

  // Fallback: when "Name" label is missed, take the line right before "Race"
  // or right after "IDENTITY CARD NO."
  const raceIdx = frontLines.findIndex((l) => /\bRace\b/i.test(l));
  if (raceIdx > 0) {
    const candidate = frontLines[raceIdx - 1];
    if (!/IDENTITY\s+CARD|REPUBLIC\s+OF\s+SINGAPORE/i.test(candidate)) {
      const cleaned = cleanName(candidate);
      if (cleaned.length >= 3) return cleaned;
    }
  }

  const idIdx = frontLines.findIndex((l) => /IDENTITY\s+CARD/i.test(l));
  if (idIdx >= 0 && idIdx + 1 < frontLines.length) {
    const candidate = frontLines[idIdx + 1];
    if (!stopPattern.test(candidate)) {
      const cleaned = cleanName(candidate);
      if (cleaned.length >= 3) return cleaned;
    }
  }

  return '';
}

function cleanName(raw: string): string {
  // Strip leading/trailing single-char or symbol watermark noise (e.g. "A TAN YEE LING A=")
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
    if (/\bSex\b/i.test(line)) {
      const sameLine = line.match(/\bSex\b[^A-Z]*(F|M|FEMALE|MALE)\b/i);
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
    if (/[a-z’'|=~><¢_\\]/.test(last)) {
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
  let startIdx = backLines.findIndex((l) => /^Address\b/i.test(l));
  if (startIdx === -1) {
    startIdx = backLines.findIndex((l) => /\bAddress\b/i.test(l));
  }

  const candidateLines =
    startIdx >= 0 ? backLines.slice(startIdx + 1) : backLines;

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

function hasBackMarkers(text: string): boolean {
  return /\bAddress\b/i.test(text) || /\bSINGAPORE\s+\d{6}\b/i.test(text);
}

function hasFrontMarkers(text: string): boolean {
  return (
    /\bIDENTITY\s+CARD/i.test(text) ||
    /\bName\b/i.test(text) ||
    /\bDate\s+of\s+Birth\b/i.test(text) ||
    Boolean(extractNric(text))
  );
}

async function splitCombinedImageIfVertical(
  buffer: Buffer
): Promise<{ topBuffer: Buffer; bottomBuffer: Buffer } | null> {
  const meta = await sharp(buffer).rotate().metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;

  if (!width || !height || height < width * 0.55) {
    return null;
  }

  const normalized = await sharp(buffer).rotate().toBuffer();
  const normMeta = await sharp(normalized).metadata();
  const w = normMeta.width ?? width;
  const h = normMeta.height ?? height;

  const topHeight = Math.round(h * 0.52);
  const bottomTop = Math.round(h * 0.48);
  const bottomHeight = h - bottomTop;

  const [topBuffer, bottomBuffer] = await Promise.all([
    sharp(normalized)
      .extract({ left: 0, top: 0, width: w, height: topHeight })
      .toBuffer(),
    sharp(normalized)
      .extract({ left: 0, top: bottomTop, width: w, height: bottomHeight })
      .toBuffer(),
  ]);

  return { topBuffer, bottomBuffer };
}

export async function extractSingaporeIc(
  frontBuffer: Buffer,
  backBuffer?: Buffer
): Promise<IcOcrResponse> {
  let frontText = '';
  let backText = '';
  let confidence = 0;
  let combinedImageDetected = false;

  if (backBuffer) {
    const [frontRes, backRes] = await Promise.all([
      recognizeBuffer(frontBuffer),
      recognizeBuffer(backBuffer),
    ]);
    frontText = frontRes.text;
    backText = backRes.text;
    confidence = Math.round((frontRes.confidence + backRes.confidence) / 2);
  } else {
    const fullRes = await recognizeBuffer(frontBuffer);
    confidence = fullRes.confidence;

    if (hasBackMarkers(fullRes.text) && hasFrontMarkers(fullRes.text)) {
      combinedImageDetected = true;
      const halves = await splitCombinedImageIfVertical(frontBuffer);
      if (halves) {
        const [topRes, bottomRes] = await Promise.all([
          recognizeBuffer(halves.topBuffer),
          recognizeBuffer(halves.bottomBuffer),
        ]);
        frontText = topRes.text;
        backText = bottomRes.text;
        confidence = Math.round((topRes.confidence + bottomRes.confidence) / 2);
      } else {
        frontText = fullRes.text;
        backText = fullRes.text;
      }
    } else {
      frontText = fullRes.text;
      backText = '';
    }
  }

  const frontLines = splitLines(frontText);
  const backLines = splitLines(backText);

  const frontNric = extractNric(frontText);
  const backNric = backText ? extractNric(backText) : '';
  const nric = frontNric || backNric;

  const fullName = extractName(frontLines);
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
    frontNric && backNric ? frontNric === backNric : null;
  const postalCodeValid = /^\d{6}$/.test(postalCode);

  const hasFrontFields = Boolean(nric || fullName);
  const hasBackFields = Boolean(address || postalCode);

  const warnings: string[] = [];
  if (!hasFrontFields) {
    warnings.push(
      'Could not clearly detect front IC details (Name / NRIC). Please check image clarity.'
    );
  }
  if (!backBuffer && !combinedImageDetected) {
    warnings.push(
      'No back IC image was provided and no back address was detected in the front image.'
    );
  } else if (!hasBackFields) {
    warnings.push(
      'Could not clearly detect residential address or postal code from the back of the IC.'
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
      `Front NRIC (${frontNric}) does not match Back NRIC (${backNric}). Ensure both photos belong to the same client.`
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
      combinedImageDetected,
      postalCodeValid,
      warnings,
    },
    confidence,
  };
}

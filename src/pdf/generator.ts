import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { PDFDocument, PageSizes, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { DocumentTemplateType, type UploadedEvidence } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  renderClinicalAbstractApplication,
  renderLetterOfDemand,
  renderMedicalReportRequest,
  renderThankYouLetter,
  renderWarrantToActAndWarning,
  type FullCaseData,
  type TemplateContext,
} from './templates.js';

function loadSignatureDataUri(signatureImagePath: string | null): string | null {
  if (!signatureImagePath) return null;
  const uploadRoot = path.resolve(process.env.UPLOAD_DIR || './uploads');
  const relative = signatureImagePath.replace(/^\/uploads\//, '');
  const fullPath = path.join(uploadRoot, relative);
  if (!fs.existsSync(fullPath)) return null;
  const ext = path.extname(fullPath).toLowerCase().replace('.', '') || 'png';
  const b64 = fs.readFileSync(fullPath).toString('base64');
  return `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${b64}`;
}

export async function renderHtmlToPdfBuffer(html: string): Promise<Buffer> {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const pdfBytes = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
    return Buffer.from(pdfBytes);
  } finally {
    await browser.close();
  }
}

export async function mergePdfBuffers(buffers: Buffer[]): Promise<Buffer> {
  const merged = await PDFDocument.create();
  for (const buf of buffers) {
    const src = await PDFDocument.load(buf, { ignoreEncryption: true });
    const pages = await merged.copyPages(src, src.getPageIndices());
    for (const p of pages) {
      merged.addPage(p);
    }
  }
  return Buffer.from(await merged.save());
}

const EVIDENCE_CATEGORY_ORDER: Record<string, number> = {
  MEDICAL_REPORT: 0,
  MC: 1,
  POLICE_REPORT: 2,
  LTA_SEARCH: 3,
  GIA_REPORT: 4,
  OTHER: 5,
};

const EVIDENCE_CATEGORY_LABELS: Record<string, string> = {
  MEDICAL_REPORT: 'Medical Report',
  MC: 'Medical Certificate (MC)',
  POLICE_REPORT: 'Police Report',
  LTA_SEARCH: 'LTA Search',
  GIA_REPORT: 'GIA Report',
  OTHER: 'Other Evidence',
};

function readEvidenceBuffer(item: UploadedEvidence): Buffer {
  if (item.fileData) {
    return Buffer.from(item.fileData);
  }
  const uploadRoot = path.resolve(process.env.UPLOAD_DIR || './uploads');
  const relative = item.filePath.replace(/^\/uploads\//, '');
  const fullPath = path.join(uploadRoot, relative);
  if (!fs.existsSync(fullPath)) {
    throw new AppError(
      `Evidence file missing on disk: "${item.title}" (${item.fileName})`,
      404
    );
  }
  return fs.readFileSync(fullPath);
}

function isNearA4(width: number, height: number): boolean {
  return (
    (width >= 580 && width <= 615 && height >= 825 && height <= 860) ||
    (height >= 580 && height <= 615 && width >= 825 && width <= 860)
  );
}

async function normalizePdfToA4(raw: Buffer): Promise<Buffer> {
  const src = await PDFDocument.load(raw, { ignoreEncryption: true });
  const srcPages = src.getPages();
  if (srcPages.length === 0) return raw;

  const allNearA4 = srcPages.every((p) => {
    const { width, height } = p.getSize();
    return isNearA4(width, height);
  });
  if (allNearA4) return raw;

  const normalized = await PDFDocument.create();
  for (let i = 0; i < srcPages.length; i++) {
    const srcPage = srcPages[i];
    const { width: srcW, height: srcH } = srcPage.getSize();
    const isLandscape = srcW > srcH;
    const targetW = isLandscape ? PageSizes.A4[1] : PageSizes.A4[0];
    const targetH = isLandscape ? PageSizes.A4[0] : PageSizes.A4[1];

    try {
      const embedded = await normalized.embedPage(srcPage);
      const page = normalized.addPage([targetW, targetH]);
      const scale = Math.min(targetW / embedded.width, targetH / embedded.height);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      page.drawPage(embedded, {
        x: (targetW - drawW) / 2,
        y: (targetH - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    } catch {
      const [copied] = await normalized.copyPages(src, [i]);
      normalized.addPage(copied);
    }
  }

  return Buffer.from(await normalized.save());
}

async function evidenceItemToPdfBuffer(item: UploadedEvidence): Promise<Buffer> {
  const raw = readEvidenceBuffer(item);

  if (item.mimeType === 'application/pdf') {
    try {
      return await normalizePdfToA4(raw);
    } catch {
      throw new AppError(
        `Unable to merge PDF "${item.title}" (${item.fileName}): file may be corrupted or encrypted.`,
        400
      );
    }
  }

  if (item.mimeType.startsWith('image/')) {
    const pngBuffer = await sharp(raw).rotate().png().toBuffer();
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage(PageSizes.A4);
    const { width: pageWidth, height: pageHeight } = page.getSize();

    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const categoryLabel = EVIDENCE_CATEGORY_LABELS[item.category] || item.category;
    const headerText = `${categoryLabel}: ${item.title}`;
    const margin = 36;
    const headerTop = pageHeight - 28;

    page.drawText(headerText.slice(0, 95), {
      x: margin,
      y: headerTop,
      size: 9,
      font,
      color: rgb(0.22, 0.26, 0.35),
    });

    const image = await pdfDoc.embedPng(pngBuffer);
    const maxWidth = pageWidth - margin * 2;
    const maxHeight = pageHeight - 56 - margin;
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;

    page.drawImage(image, {
      x: (pageWidth - drawWidth) / 2,
      y: margin + (maxHeight - drawHeight) / 2,
      width: drawWidth,
      height: drawHeight,
    });

    return Buffer.from(await pdfDoc.save());
  }

  throw new AppError(
    `Unsupported evidence file type "${item.mimeType}" for "${item.title}"`,
    400
  );
}

export interface OnboardingPackOptions {
  packTypes?: DocumentTemplateType[];
  includeEvidence?: boolean;
  evidenceIds?: string[];
}

export function renderTemplateHtml(
  templateType: DocumentTemplateType,
  ctx: TemplateContext
): string {
  switch (templateType) {
    case DocumentTemplateType.THANK_YOU_LETTER:
      return renderThankYouLetter(ctx);
    case DocumentTemplateType.WARRANT_TO_ACT_AND_WARNING:
      return renderWarrantToActAndWarning(ctx);
    case DocumentTemplateType.CLINICAL_ABSTRACT_APPLICATION:
      return renderClinicalAbstractApplication(ctx);
    case DocumentTemplateType.MEDICAL_REPORT_REQUEST:
      return renderMedicalReportRequest(ctx);
    case DocumentTemplateType.LETTER_OF_DEMAND:
      return renderLetterOfDemand(ctx);
    default:
      throw new AppError(`Unsupported template type: ${templateType}`, 400);
  }
}

export async function generateCasePdfBuffer(
  caseId: string,
  templateType: DocumentTemplateType,
  options?: OnboardingPackOptions
): Promise<{ buffer: Buffer; caseData: FullCaseData }> {
  const caseData = await prisma.case.findUnique({
    where: { id: caseId },
    include: {
      client: true,
      hospital: true,
      insurer: true,
      medicalExpert: true,
      damages: { orderBy: { sortOrder: 'asc' } },
      disbursements: { orderBy: { sortOrder: 'asc' } },
      caseDocuments: { orderBy: { sortOrder: 'asc' } },
    },
  });

  if (!caseData) {
    throw new AppError('Case not found', 404);
  }

  const firm = await prisma.firmSettings.upsert({
    where: { id: 'default' },
    update: {},
    create: { id: 'default' },
  });

  const signatureDataUri = loadSignatureDataUri(firm.signatureImagePath);
  const ctx: TemplateContext = {
    firm,
    caseData,
    signatureDataUri,
    letterDate: new Date(),
  };

  if (templateType === DocumentTemplateType.ONBOARDING_PACK) {
    const types =
      options?.packTypes && options.packTypes.length > 0
        ? options.packTypes
        : [
            DocumentTemplateType.THANK_YOU_LETTER,
            DocumentTemplateType.WARRANT_TO_ACT_AND_WARNING,
            DocumentTemplateType.CLINICAL_ABSTRACT_APPLICATION,
          ];
    const buffers: Buffer[] = [];
    for (const t of types) {
      const html = renderTemplateHtml(t, ctx);
      buffers.push(await renderHtmlToPdfBuffer(html));
    }

    const includeEvidence = options?.includeEvidence ?? true;
    if (includeEvidence) {
      const evidenceItems = await prisma.uploadedEvidence.findMany({
        where: {
          caseId,
          ...(options?.evidenceIds && options.evidenceIds.length > 0
            ? { id: { in: options.evidenceIds } }
            : {}),
        },
        orderBy: { uploadedAt: 'asc' },
      });

      evidenceItems.sort((a, b) => {
        const orderA = EVIDENCE_CATEGORY_ORDER[a.category] ?? 99;
        const orderB = EVIDENCE_CATEGORY_ORDER[b.category] ?? 99;
        if (orderA !== orderB) return orderA - orderB;
        return a.uploadedAt.getTime() - b.uploadedAt.getTime();
      });

      for (const item of evidenceItems) {
        buffers.push(await evidenceItemToPdfBuffer(item));
      }
    }

    return { buffer: await mergePdfBuffers(buffers), caseData };
  }

  const html = renderTemplateHtml(templateType, ctx);
  const buffer = await renderHtmlToPdfBuffer(html);
  return { buffer, caseData };
}

export async function saveGeneratedPdf(
  caseId: string,
  templateType: DocumentTemplateType,
  userId: string,
  options?: OnboardingPackOptions
) {
  const { buffer, caseData } = await generateCasePdfBuffer(
    caseId,
    templateType,
    options
  );

  const lastDoc = await prisma.generatedDocument.findFirst({
    where: { caseId, templateType },
    orderBy: { version: 'desc' },
  });
  const version = (lastDoc?.version ?? 0) + 1;

  const safeRef = caseData.ourRef.replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileName = `${safeRef}_${templateType}_v${version}.pdf`;

  const record = await prisma.generatedDocument.create({
    data: {
      caseId,
      templateType,
      version,
      fileName,
      filePath: `/uploads/generated/${caseId}/${fileName}`,
      fileData: new Uint8Array(buffer),
      generatedById: userId,
    },
    select: {
      id: true,
      caseId: true,
      templateType: true,
      version: true,
      fileName: true,
      filePath: true,
      generatedById: true,
      createdAt: true,
      generatedBy: { select: { fullName: true, email: true } },
    },
  });

  return { record, buffer };
}

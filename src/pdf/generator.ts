import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { PDFDocument } from 'pdf-lib';
import { DocumentTemplateType } from '@prisma/client';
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
    const src = await PDFDocument.load(buf);
    const pages = await merged.copyPages(src, src.getPageIndices());
    for (const p of pages) {
      merged.addPage(p);
    }
  }
  return Buffer.from(await merged.save());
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
  packTypes?: DocumentTemplateType[]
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
      packTypes && packTypes.length > 0
        ? packTypes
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
  packTypes?: DocumentTemplateType[]
) {
  const { buffer, caseData } = await generateCasePdfBuffer(
    caseId,
    templateType,
    packTypes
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

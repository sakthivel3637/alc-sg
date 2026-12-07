import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DocumentTemplateType } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { assertCaseAccess } from '../lib/caseAccess.js';
import { authenticate } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  generateCasePdfBuffer,
  renderTemplateHtml,
  saveGeneratedPdf,
} from '../pdf/generator.js';

const router = Router();
router.use(authenticate);

const generateSchema = z.object({
  templateType: z.nativeEnum(DocumentTemplateType),
  previewOnly: z.boolean().default(false),
  packTypes: z.array(z.nativeEnum(DocumentTemplateType)).optional(),
  includeEvidence: z.boolean().default(true),
  evidenceIds: z.array(z.string()).optional(),
});

router.get('/cases/:caseId/documents', async (req, res, next) => {
  try {
    const caseId = String(req.params.caseId);
    await assertCaseAccess(caseId, req.user!);
    const documents = await prisma.generatedDocument.findMany({
      where: { caseId },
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
      orderBy: { createdAt: 'desc' },
    });
    res.json({ documents });
  } catch (err) {
    next(err);
  }
});

router.post('/cases/:caseId/documents/generate', async (req, res, next) => {
  try {
    const caseId = String(req.params.caseId);
    await assertCaseAccess(caseId, req.user!);
    const { templateType, previewOnly, packTypes, includeEvidence, evidenceIds } =
      generateSchema.parse(req.body);
    const packOptions = { packTypes, includeEvidence, evidenceIds };

    if (previewOnly) {
      const { buffer, caseData } = await generateCasePdfBuffer(
        caseId,
        templateType,
        packOptions
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${caseData.ourRef}_${templateType}_preview.pdf"`
      );
      res.send(buffer);
      return;
    }

    const { record } = await saveGeneratedPdf(
      caseId,
      templateType,
      req.user!.userId,
      packOptions
    );
    res.status(201).json({ document: record });
  } catch (err) {
    next(err);
  }
});

router.get('/cases/:caseId/documents/preview-html', async (req, res, next) => {
  try {
    const caseId = String(req.params.caseId);
    await assertCaseAccess(caseId, req.user!);
    const templateType = z
      .nativeEnum(DocumentTemplateType)
      .parse(req.query.templateType);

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
    if (!caseData) throw new AppError('Case not found', 404);

    const firm = await prisma.firmSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
    });

    const html = renderTemplateHtml(templateType, {
      firm,
      caseData,
      letterDate: new Date(),
    });
    res.setHeader('Content-Type', 'text/html');
    res.send(html);
  } catch (err) {
    next(err);
  }
});

router.get('/documents/:docId/download', async (req, res, next) => {
  try {
    const doc = await prisma.generatedDocument.findUnique({
      where: { id: String(req.params.docId) },
    });
    if (!doc) throw new AppError('Document not found', 404);
    await assertCaseAccess(doc.caseId, req.user!);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.fileName}"`);

    if (doc.fileData) {
      res.send(Buffer.from(doc.fileData));
      return;
    }

    const uploadRoot = path.resolve(process.env.UPLOAD_DIR || './uploads');
    const relative = doc.filePath.replace(/^\/uploads\//, '');
    const fullPath = path.join(uploadRoot, relative);
    if (!fs.existsSync(fullPath)) {
      throw new AppError('PDF file missing on disk', 404);
    }

    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    next(err);
  }
});

router.delete('/documents/:docId', async (req, res, next) => {
  try {
    const docId = String(req.params.docId);
    const doc = await prisma.generatedDocument.findUnique({ where: { id: docId } });
    if (!doc) throw new AppError('Document not found', 404);
    await assertCaseAccess(doc.caseId, req.user!);

    await prisma.generatedDocument.delete({ where: { id: docId } });

    const uploadRoot = path.resolve(process.env.UPLOAD_DIR || './uploads');
    const relative = doc.filePath.replace(/^\/uploads\//, '');
    const fullPath = path.join(uploadRoot, relative);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;

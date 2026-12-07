import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { assertCaseAccess } from '../lib/caseAccess.js';
import { authenticate } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

const uploadRoot = path.resolve(process.env.UPLOAD_DIR || './uploads');

const evidenceSelect = {
  id: true,
  caseId: true,
  title: true,
  category: true,
  fileName: true,
  filePath: true,
  mimeType: true,
  fileSize: true,
  uploadedAt: true,
} as const;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
    ];
    if (!allowed.includes(file.mimetype)) {
      cb(new AppError('Only PDF, PNG, JPEG, or WebP files are allowed', 400));
      return;
    }
    cb(null, true);
  },
});

const uploadMetaSchema = z.object({
  title: z.string().min(1),
  category: z
    .enum([
      'MEDICAL_REPORT',
      'MC',
      'POLICE_REPORT',
      'LTA_SEARCH',
      'GIA_REPORT',
      'OTHER',
    ])
    .default('OTHER'),
});

router.get('/cases/:caseId/evidence', async (req, res, next) => {
  try {
    const caseId = String(req.params.caseId);
    await assertCaseAccess(caseId, req.user!);
    const evidence = await prisma.uploadedEvidence.findMany({
      where: { caseId },
      select: evidenceSelect,
      orderBy: { uploadedAt: 'desc' },
    });
    res.json({ evidence });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/cases/:caseId/evidence',
  upload.single('file'),
  async (req, res, next) => {
    try {
      const caseId = String(req.params.caseId);
      await assertCaseAccess(caseId, req.user!);
      if (!req.file) {
        throw new AppError('File is required', 400);
      }

      const meta = uploadMetaSchema.parse(req.body);
      const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storedName = `${Date.now()}_${safeName}`;
      const record = await prisma.uploadedEvidence.create({
        data: {
          caseId,
          title: meta.title,
          category: meta.category,
          fileName: req.file.originalname,
          filePath: `/uploads/evidence/${caseId}/${storedName}`,
          fileData: new Uint8Array(req.file.buffer),
          mimeType: req.file.mimetype,
          fileSize: req.file.size,
        },
        select: evidenceSelect,
      });

      res.status(201).json({ evidence: record });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/evidence/:evidenceId/download', async (req, res, next) => {
  try {
    const item = await prisma.uploadedEvidence.findUnique({
      where: { id: String(req.params.evidenceId) },
    });
    if (!item) throw new AppError('Evidence file not found', 404);
    await assertCaseAccess(item.caseId, req.user!);

    const asciiFallback = item.fileName.replace(/[^\x20-\x7E]|["\\]/g, '_');
    res.setHeader('Content-Type', item.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(item.fileName)}`
    );

    if (item.fileData) {
      res.send(Buffer.from(item.fileData));
      return;
    }

    const relative = item.filePath.replace(/^\/uploads\//, '');
    const fullPath = path.join(uploadRoot, relative);
    if (!fs.existsSync(fullPath)) {
      throw new AppError('File missing on disk', 404);
    }

    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    next(err);
  }
});

router.delete('/evidence/:evidenceId', async (req, res, next) => {
  try {
    const id = String(req.params.evidenceId);
    const item = await prisma.uploadedEvidence.findUnique({ where: { id } });
    if (!item) throw new AppError('Evidence file not found', 404);
    await assertCaseAccess(item.caseId, req.user!);

    await prisma.uploadedEvidence.delete({ where: { id } });

    const relative = item.filePath.replace(/^\/uploads\//, '');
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

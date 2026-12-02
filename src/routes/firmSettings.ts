import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();

const uploadDir = path.resolve(process.env.UPLOAD_DIR || './uploads', 'firm');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.png';
    cb(null, `firm-asset-${Date.now()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) {
      cb(new AppError('Only PNG, JPEG, or WebP images are allowed', 400));
      return;
    }
    cb(null, true);
  },
});

const updateSettingsSchema = z.object({
  firmName: z.string().min(2),
  firmSubtitle: z.string().min(2),
  uenNumber: z.string().min(2),
  addressLine1: z.string().min(2),
  addressLine2: z.string().min(1),
  postalCode: z.string().min(2),
  telephone: z.string().min(4),
  fax: z.string().min(4),
  email: z.string().email(),
  refPrefix: z.string().min(1).max(10),
  refSuffix: z.string().min(1).max(5),
  currentRefYear: z.coerce.number().int().min(2000).max(2100),
  nextRefSequence: z.coerce.number().int().min(1),
});

router.get('/', authenticate, async (_req, res, next) => {
  try {
    const settings = await prisma.firmSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
    });
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.put(
  '/',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const data = updateSettingsSchema.parse(req.body);
      const settings = await prisma.firmSettings.upsert({
        where: { id: 'default' },
        update: data,
        create: { id: 'default', ...data },
      });
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/assets/:assetType',
  authenticate,
  requireRole(UserRole.ADMIN),
  upload.single('file'),
  async (req, res, next) => {
    try {
      const { assetType } = req.params;
      if (assetType !== 'signature' && assetType !== 'logo') {
        throw new AppError('Invalid asset type', 400);
      }
      if (!req.file) {
        throw new AppError('File is required', 400);
      }

      const publicPath = `/uploads/firm/${req.file.filename}`;
      const updateData =
        assetType === 'signature'
          ? { signatureImagePath: publicPath }
          : { letterheadLogoPath: publicPath };

      const settings = await prisma.firmSettings.upsert({
        where: { id: 'default' },
        update: updateData,
        create: { id: 'default', ...updateData },
      });

      res.json({ settings });
    } catch (err) {
      next(err);
    }
  }
);

export default router;

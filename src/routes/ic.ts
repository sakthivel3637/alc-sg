import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { extractSingaporeIc } from '../lib/icOcr.js';

const router = Router();
router.use(authenticate);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.mimetype)) {
      cb(new AppError('Only PNG, JPEG, or WebP images are allowed', 400));
      return;
    }
    cb(null, true);
  },
});

router.post(
  '/extract',
  upload.fields([
    { name: 'front', maxCount: 1 },
    { name: 'back', maxCount: 1 },
  ]),
  async (req, res, next) => {
    try {
      const files = req.files as
        | { [fieldname: string]: Express.Multer.File[] }
        | undefined;
      const frontFile = files?.front?.[0];
      const backFile = files?.back?.[0];

      if (!frontFile) {
        throw new AppError('Front IC image is required', 400);
      }

      const result = await extractSingaporeIc(
        frontFile.buffer,
        backFile?.buffer
      );

      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

export default router;

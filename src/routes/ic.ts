import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { extractSingaporeIc, extractSingaporeIcFromPdf } from '../lib/icOcr.js';

const router = Router();
router.use(authenticate);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'pdf') {
      if (file.mimetype !== 'application/pdf') {
        cb(new AppError('Only PDF files are allowed in the PDF upload slot', 400));
        return;
      }
      cb(null, true);
      return;
    }

    const allowedImages = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedImages.includes(file.mimetype)) {
      cb(new AppError('Only PNG, JPEG, or WebP images are allowed for IC photos', 400));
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
    { name: 'pdf', maxCount: 1 },
  ]),
  async (req, res, next) => {
    try {
      const files = req.files as
        | { [fieldname: string]: Express.Multer.File[] }
        | undefined;
      const frontFile = files?.front?.[0];
      const backFile = files?.back?.[0];
      const pdfFile = files?.pdf?.[0];

      if (pdfFile) {
        const result = await extractSingaporeIcFromPdf(pdfFile.buffer);
        res.json(result);
        return;
      }

      if (!frontFile || !backFile) {
        throw new AppError(
          'Both Front and Back IC images are required, or upload a PDF.',
          400
        );
      }

      const result = await extractSingaporeIc(frontFile.buffer, backFile.buffer);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

export default router;

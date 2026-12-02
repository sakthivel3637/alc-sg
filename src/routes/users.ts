import { Router } from 'express';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();

const updateUserSchema = z.object({
  fullName: z.string().min(2).optional(),
  role: z.nativeEnum(UserRole).optional(),
  isActive: z.boolean().optional(),
});

router.get(
  '/',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (_req, res, next) => {
    try {
      const users = await prisma.user.findMany({
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      });
      res.json({ users });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const data = updateUserSchema.parse(req.body);

      if (id === req.user!.userId && data.isActive === false) {
        throw new AppError('You cannot deactivate your own account', 400);
      }

      const user = await prisma.user.update({
        where: { id },
        data,
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      });

      res.json({ user });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req, res, next) => {
    try {
      const id = String(req.params.id);
      if (id === req.user!.userId) {
        throw new AppError('You cannot delete your own account', 400);
      }

      const existing = await prisma.user.findUnique({ where: { id } });
      if (!existing) {
        throw new AppError('User not found', 404);
      }

      await prisma.$transaction(async (tx) => {
        await tx.case.updateMany({
          where: { createdById: id },
          data: { createdById: req.user!.userId },
        });
        await tx.case.updateMany({
          where: { assignedSolicitorId: id },
          data: { assignedSolicitorId: null },
        });
        await tx.generatedDocument.updateMany({
          where: { generatedById: id },
          data: { generatedById: req.user!.userId },
        });
        await tx.auditLog.updateMany({
          where: { userId: id },
          data: { userId: null },
        });
        await tx.user.delete({ where: { id } });
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }
);

export default router;

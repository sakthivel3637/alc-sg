import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';

export class AppError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation error',
      details: err.errors.map((e) => ({
        path: e.path.join('.'),
        message: e.message,
      })),
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const target = Array.isArray(err.meta?.target)
        ? err.meta.target.join(', ')
        : String(err.meta?.target || 'field');
      let message = `Duplicate value for ${target}.`;
      if (target.includes('ourRef')) {
        message =
          'A case with this Our Ref already exists. Leave Our Ref blank (and check Next Sequence in Firm Settings) or enter a unique reference.';
      } else if (target.includes('nric')) {
        message = 'A client with this NRIC / FIN already exists.';
      } else if (target.includes('email')) {
        message = 'An account with this email already exists.';
      }
      res.status(409).json({ error: message });
      return;
    }

    if (err.code === 'P2003') {
      res.status(400).json({
        error:
          'Referenced record was not found. If the database was recently reset, please sign out and sign in again.',
      });
      return;
    }

    if (err.code === 'P2025') {
      res.status(404).json({ error: 'Record not found.' });
      return;
    }
  }

  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
}

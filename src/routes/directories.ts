import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

const hospitalSchema = z.object({
  name: z.string().min(2),
  department: z.string().min(1).default('Medical Records Office'),
  address: z.string().min(2),
  postalCode: z.string().optional().nullable(),
  telephone: z.string().optional().nullable(),
  email: z.string().email().optional().or(z.literal('')).nullable(),
  isNuhsGroup: z.boolean().default(false),
});

const insurerSchema = z.object({
  name: z.string().min(2),
  attentionLine: z.string().min(1).default('Manager/Motor Claims Department'),
  address: z.string().min(2),
  postalCode: z.string().optional().nullable(),
  email: z.string().email().optional().or(z.literal('')).nullable(),
  telephone: z.string().optional().nullable(),
});

const medicalExpertSchema = z.object({
  name: z.string().min(2),
  specialty: z.string().min(2),
  clinicName: z.string().min(2),
  address: z.string().optional().nullable(),
  telephone: z.string().optional().nullable(),
  email: z.string().email().optional().or(z.literal('')).nullable(),
});

function cleanOptional(val: string | null | undefined): string | null {
  if (!val || val.trim() === '') return null;
  return val.trim();
}

// Hospitals
router.get('/hospitals', async (_req, res, next) => {
  try {
    const hospitals = await prisma.hospital.findMany({ orderBy: { name: 'asc' } });
    res.json({ hospitals });
  } catch (err) {
    next(err);
  }
});

router.post('/hospitals', async (req, res, next) => {
  try {
    const data = hospitalSchema.parse(req.body);
    const hospital = await prisma.hospital.create({
      data: {
        ...data,
        postalCode: cleanOptional(data.postalCode),
        telephone: cleanOptional(data.telephone),
        email: cleanOptional(data.email),
      },
    });
    res.status(201).json({ hospital });
  } catch (err) {
    next(err);
  }
});

router.put('/hospitals/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const data = hospitalSchema.parse(req.body);
    const hospital = await prisma.hospital.update({
      where: { id },
      data: {
        ...data,
        postalCode: cleanOptional(data.postalCode),
        telephone: cleanOptional(data.telephone),
        email: cleanOptional(data.email),
      },
    });
    res.json({ hospital });
  } catch (err) {
    next(err);
  }
});

router.delete('/hospitals/:id', async (req, res, next) => {
  try {
    await prisma.hospital.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Insurers
router.get('/insurers', async (_req, res, next) => {
  try {
    const insurers = await prisma.insurer.findMany({ orderBy: { name: 'asc' } });
    res.json({ insurers });
  } catch (err) {
    next(err);
  }
});

router.post('/insurers', async (req, res, next) => {
  try {
    const data = insurerSchema.parse(req.body);
    const insurer = await prisma.insurer.create({
      data: {
        ...data,
        postalCode: cleanOptional(data.postalCode),
        telephone: cleanOptional(data.telephone),
        email: cleanOptional(data.email),
      },
    });
    res.status(201).json({ insurer });
  } catch (err) {
    next(err);
  }
});

router.put('/insurers/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const data = insurerSchema.parse(req.body);
    const insurer = await prisma.insurer.update({
      where: { id },
      data: {
        ...data,
        postalCode: cleanOptional(data.postalCode),
        telephone: cleanOptional(data.telephone),
        email: cleanOptional(data.email),
      },
    });
    res.json({ insurer });
  } catch (err) {
    next(err);
  }
});

router.delete('/insurers/:id', async (req, res, next) => {
  try {
    await prisma.insurer.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Medical Experts
router.get('/medical-experts', async (_req, res, next) => {
  try {
    const medicalExperts = await prisma.medicalExpert.findMany({
      orderBy: { name: 'asc' },
    });
    res.json({ medicalExperts });
  } catch (err) {
    next(err);
  }
});

router.post('/medical-experts', async (req, res, next) => {
  try {
    const data = medicalExpertSchema.parse(req.body);
    const medicalExpert = await prisma.medicalExpert.create({
      data: {
        ...data,
        address: cleanOptional(data.address),
        telephone: cleanOptional(data.telephone),
        email: cleanOptional(data.email),
      },
    });
    res.status(201).json({ medicalExpert });
  } catch (err) {
    next(err);
  }
});

router.put('/medical-experts/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const data = medicalExpertSchema.parse(req.body);
    const medicalExpert = await prisma.medicalExpert.update({
      where: { id },
      data: {
        ...data,
        address: cleanOptional(data.address),
        telephone: cleanOptional(data.telephone),
        email: cleanOptional(data.email),
      },
    });
    res.json({ medicalExpert });
  } catch (err) {
    next(err);
  }
});

router.delete('/medical-experts/:id', async (req, res, next) => {
  try {
    await prisma.medicalExpert.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;

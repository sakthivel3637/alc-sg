import { Router } from 'express';
import { z } from 'zod';
import {
  CaseStatus,
  ClientRoleInAccident,
  DamageCategory,
  GenderPronoun,
  IcType,
  Prisma,
} from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { assertCaseAccess, buildCaseAccessWhere } from '../lib/caseAccess.js';
import { authenticate } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();
router.use(authenticate);

const clientInputSchema = z.object({
  fullName: z.string().min(2),
  nric: z.string().min(4),
  icType: z.nativeEnum(IcType).default(IcType.PINK),
  pronoun: z.nativeEnum(GenderPronoun).default(GenderPronoun.HIS),
  address: z.string().min(2),
  postalCode: z.string().optional().nullable(),
  occupation: z.string().optional().nullable(),
  homePhone: z.string().optional().nullable(),
  mobilePhone: z.string().optional().nullable(),
  email: z.string().email().optional().or(z.literal('')).nullable(),
  hasPriorClaim: z.boolean().default(false),
  priorClaimDate: z.string().optional().nullable(),
  priorClaimLawFirm: z.string().optional().nullable(),
});

const damageItemSchema = z.object({
  category: z.nativeEnum(DamageCategory),
  description: z.string().min(1),
  amount: z.coerce.number().nonnegative().optional().nullable(),
  toBeAssessed: z.boolean().default(false),
});

const disbursementItemSchema = z.object({
  description: z.string().min(1),
  amount: z.coerce.number().nonnegative(),
});

const documentListItemSchema = z.object({
  docDate: z.string().min(1),
  description: z.string().min(1),
});

const caseUpsertSchema = z.object({
  ourRef: z.string().optional().nullable(),
  yourRef: z.string().optional().nullable(),
  status: z.nativeEnum(CaseStatus).default(CaseStatus.NEW_INTAKE),
  client: clientInputSchema,
  accidentDate: z.string().min(1),
  accidentTime: z.string().optional().nullable(),
  accidentLocation: z.string().min(2),
  clientRole: z.nativeEnum(ClientRoleInAccident).default(ClientRoleInAccident.DRIVER),
  clientVehicleNo: z.string().optional().nullable(),
  thirdPartyVehicleNo: z.string().optional().nullable(),
  policeInvestigation: z.string().default('Not available at the moment.'),
  insurerId: z.string().optional().nullable(),
  hospitalId: z.string().optional().nullable(),
  medicalExpertId: z.string().optional().nullable(),
  assignedSolicitorId: z.string().optional().nullable(),
  treatmentType: z.string().optional().nullable(),
  treatmentFrom: z.string().optional().nullable(),
  treatmentTo: z.string().optional().nullable(),
  admissionOrOutpatientNo: z.string().optional().nullable(),
  attendingDoctor: z.string().optional().nullable(),
  medicalSpecialty: z.string().optional().nullable(),
  diagnosis: z.string().optional().nullable(),
  mcStartDate: z.string().optional().nullable(),
  mcEndDate: z.string().optional().nullable(),
  mcNumber: z.string().optional().nullable(),
  damages: z.array(damageItemSchema).default([]),
  disbursements: z.array(disbursementItemSchema).default([]),
  caseDocuments: z.array(documentListItemSchema).default([]),
});

function cleanStr(val: string | null | undefined): string | null {
  if (!val || val.trim() === '') return null;
  return val.trim();
}

function parseOptionalDate(val: string | null | undefined): Date | null {
  if (!val || val.trim() === '') return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function buildInitials(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'CL';
  return parts
    .slice(0, 4)
    .map((p) => p[0].toUpperCase())
    .join('');
}

router.get('/', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

    const accessWhere = buildCaseAccessWhere(req.user!);
    const filters: Prisma.CaseWhereInput[] = [accessWhere];
    if (status && status in CaseStatus) {
      filters.push({ status: status as CaseStatus });
    }
    if (q) {
      filters.push({
        OR: [
          { ourRef: { contains: q, mode: 'insensitive' } },
          { clientVehicleNo: { contains: q, mode: 'insensitive' } },
          { thirdPartyVehicleNo: { contains: q, mode: 'insensitive' } },
          { client: { fullName: { contains: q, mode: 'insensitive' } } },
          { client: { nric: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const cases = await prisma.case.findMany({
      where: { AND: filters },
      include: {
        client: true,
        insurer: true,
        hospital: true,
        medicalExpert: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ cases });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    await assertCaseAccess(id, req.user!);
    const caseRecord = await prisma.case.findUnique({
      where: { id },
      include: {
        client: true,
        insurer: true,
        hospital: true,
        medicalExpert: true,
        damages: { orderBy: { sortOrder: 'asc' } },
        disbursements: { orderBy: { sortOrder: 'asc' } },
        caseDocuments: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!caseRecord) {
      throw new AppError('Case not found', 404);
    }
    res.json({ case: caseRecord });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const data = caseUpsertSchema.parse(req.body);
    const accidentDate = parseOptionalDate(data.accidentDate);
    if (!accidentDate) {
      throw new AppError('Valid accident date is required', 400);
    }

    const created = await prisma.$transaction(async (tx) => {
      const normalizedNric = data.client.nric.trim().toUpperCase();
      const client = await tx.client.upsert({
        where: { nric: normalizedNric },
        update: {
          fullName: data.client.fullName.trim(),
          icType: data.client.icType,
          pronoun: data.client.pronoun,
          address: data.client.address.trim(),
          postalCode: cleanStr(data.client.postalCode),
          occupation: cleanStr(data.client.occupation),
          homePhone: cleanStr(data.client.homePhone),
          mobilePhone: cleanStr(data.client.mobilePhone),
          email: cleanStr(data.client.email),
          hasPriorClaim: data.client.hasPriorClaim,
          priorClaimDate: cleanStr(data.client.priorClaimDate),
          priorClaimLawFirm: cleanStr(data.client.priorClaimLawFirm),
        },
        create: {
          fullName: data.client.fullName.trim(),
          nric: normalizedNric,
          icType: data.client.icType,
          pronoun: data.client.pronoun,
          address: data.client.address.trim(),
          postalCode: cleanStr(data.client.postalCode),
          occupation: cleanStr(data.client.occupation),
          homePhone: cleanStr(data.client.homePhone),
          mobilePhone: cleanStr(data.client.mobilePhone),
          email: cleanStr(data.client.email),
          hasPriorClaim: data.client.hasPriorClaim,
          priorClaimDate: cleanStr(data.client.priorClaimDate),
          priorClaimLawFirm: cleanStr(data.client.priorClaimLawFirm),
        },
      });

      let ourRef = cleanStr(data.ourRef);
      if (!ourRef) {
        const settings = await tx.firmSettings.upsert({
          where: { id: 'default' },
          update: {},
          create: { id: 'default' },
        });
        const initials = buildInitials(client.fullName);
        ourRef = `${settings.refPrefix}.${settings.currentRefYear}.${settings.nextRefSequence}.${initials}.${settings.refSuffix}`;
        await tx.firmSettings.update({
          where: { id: 'default' },
          data: { nextRefSequence: { increment: 1 } },
        });
      }

      return tx.case.create({
        data: {
          ourRef,
          yourRef: cleanStr(data.yourRef),
          status: data.status,
          clientId: client.id,
          createdById: req.user!.userId,
          assignedSolicitorId: cleanStr(data.assignedSolicitorId),
          accidentDate,
          accidentTime: cleanStr(data.accidentTime),
          accidentLocation: data.accidentLocation.trim(),
          clientRole: data.clientRole,
          clientVehicleNo: cleanStr(data.clientVehicleNo)?.toUpperCase() ?? null,
          thirdPartyVehicleNo: cleanStr(data.thirdPartyVehicleNo)?.toUpperCase() ?? null,
          policeInvestigation: data.policeInvestigation,
          insurerId: cleanStr(data.insurerId),
          hospitalId: cleanStr(data.hospitalId),
          medicalExpertId: cleanStr(data.medicalExpertId),
          treatmentType: cleanStr(data.treatmentType),
          treatmentFrom: parseOptionalDate(data.treatmentFrom),
          treatmentTo: parseOptionalDate(data.treatmentTo),
          admissionOrOutpatientNo: cleanStr(data.admissionOrOutpatientNo),
          attendingDoctor: cleanStr(data.attendingDoctor),
          medicalSpecialty: cleanStr(data.medicalSpecialty),
          diagnosis: cleanStr(data.diagnosis),
          mcStartDate: parseOptionalDate(data.mcStartDate),
          mcEndDate: parseOptionalDate(data.mcEndDate),
          mcNumber: cleanStr(data.mcNumber),
          damages: {
            create: data.damages.map((d, idx) => ({
              category: d.category,
              description: d.description,
              amount: d.toBeAssessed ? null : (d.amount ?? null),
              toBeAssessed: d.toBeAssessed,
              sortOrder: idx,
            })),
          },
          disbursements: {
            create: data.disbursements.map((d, idx) => ({
              description: d.description,
              amount: d.amount,
              sortOrder: idx,
            })),
          },
          caseDocuments: {
            create: data.caseDocuments.map((d, idx) => ({
              docDate: d.docDate,
              description: d.description,
              sortOrder: idx,
            })),
          },
        },
        include: {
          client: true,
          insurer: true,
          hospital: true,
          medicalExpert: true,
          damages: { orderBy: { sortOrder: 'asc' } },
          disbursements: { orderBy: { sortOrder: 'asc' } },
          caseDocuments: { orderBy: { sortOrder: 'asc' } },
        },
      });
    });

    res.status(201).json({ case: created });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    await assertCaseAccess(id, req.user!);
    const data = caseUpsertSchema.parse(req.body);
    const accidentDate = parseOptionalDate(data.accidentDate);
    if (!accidentDate) {
      throw new AppError('Valid accident date is required', 400);
    }

    const existing = await prisma.case.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError('Case not found', 404);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const normalizedNric = data.client.nric.trim().toUpperCase();
      await tx.client.update({
        where: { id: existing.clientId },
        data: {
          fullName: data.client.fullName.trim(),
          nric: normalizedNric,
          icType: data.client.icType,
          pronoun: data.client.pronoun,
          address: data.client.address.trim(),
          postalCode: cleanStr(data.client.postalCode),
          occupation: cleanStr(data.client.occupation),
          homePhone: cleanStr(data.client.homePhone),
          mobilePhone: cleanStr(data.client.mobilePhone),
          email: cleanStr(data.client.email),
          hasPriorClaim: data.client.hasPriorClaim,
          priorClaimDate: cleanStr(data.client.priorClaimDate),
          priorClaimLawFirm: cleanStr(data.client.priorClaimLawFirm),
        },
      });

      await tx.damageItem.deleteMany({ where: { caseId: id } });
      await tx.disbursementItem.deleteMany({ where: { caseId: id } });
      await tx.caseDocumentListItem.deleteMany({ where: { caseId: id } });

      return tx.case.update({
        where: { id },
        data: {
          ourRef: cleanStr(data.ourRef) || existing.ourRef,
          yourRef: cleanStr(data.yourRef),
          status: data.status,
          assignedSolicitorId: cleanStr(data.assignedSolicitorId),
          accidentDate,
          accidentTime: cleanStr(data.accidentTime),
          accidentLocation: data.accidentLocation.trim(),
          clientRole: data.clientRole,
          clientVehicleNo: cleanStr(data.clientVehicleNo)?.toUpperCase() ?? null,
          thirdPartyVehicleNo: cleanStr(data.thirdPartyVehicleNo)?.toUpperCase() ?? null,
          policeInvestigation: data.policeInvestigation,
          insurerId: cleanStr(data.insurerId),
          hospitalId: cleanStr(data.hospitalId),
          medicalExpertId: cleanStr(data.medicalExpertId),
          treatmentType: cleanStr(data.treatmentType),
          treatmentFrom: parseOptionalDate(data.treatmentFrom),
          treatmentTo: parseOptionalDate(data.treatmentTo),
          admissionOrOutpatientNo: cleanStr(data.admissionOrOutpatientNo),
          attendingDoctor: cleanStr(data.attendingDoctor),
          medicalSpecialty: cleanStr(data.medicalSpecialty),
          diagnosis: cleanStr(data.diagnosis),
          mcStartDate: parseOptionalDate(data.mcStartDate),
          mcEndDate: parseOptionalDate(data.mcEndDate),
          mcNumber: cleanStr(data.mcNumber),
          damages: {
            create: data.damages.map((d, idx) => ({
              category: d.category,
              description: d.description,
              amount: d.toBeAssessed ? null : (d.amount ?? null),
              toBeAssessed: d.toBeAssessed,
              sortOrder: idx,
            })),
          },
          disbursements: {
            create: data.disbursements.map((d, idx) => ({
              description: d.description,
              amount: d.amount,
              sortOrder: idx,
            })),
          },
          caseDocuments: {
            create: data.caseDocuments.map((d, idx) => ({
              docDate: d.docDate,
              description: d.description,
              sortOrder: idx,
            })),
          },
        },
        include: {
          client: true,
          insurer: true,
          hospital: true,
          medicalExpert: true,
          damages: { orderBy: { sortOrder: 'asc' } },
          disbursements: { orderBy: { sortOrder: 'asc' } },
          caseDocuments: { orderBy: { sortOrder: 'asc' } },
        },
      });
    });

    res.json({ case: updated });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/status', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    await assertCaseAccess(id, req.user!);
    const { status } = z.object({ status: z.nativeEnum(CaseStatus) }).parse(req.body);
    const updated = await prisma.case.update({
      where: { id },
      data: { status },
    });
    res.json({ case: updated });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    await assertCaseAccess(id, req.user!);
    await prisma.case.delete({ where: { id } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;

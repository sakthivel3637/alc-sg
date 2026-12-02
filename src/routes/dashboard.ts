import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { buildCaseAccessWhere } from '../lib/caseAccess.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

router.get('/stats', async (req, res, next) => {
  try {
    const caseWhere = buildCaseAccessWhere(req.user!);
    const hasCaseScope = Object.keys(caseWhere).length > 0;

    const [
      totalCases,
      totalClients,
      totalGeneratedDocs,
      totalEvidenceFiles,
      groupedStatuses,
      groupedClientRoles,
      groupedEvidenceCategories,
      groupedDocumentTypes,
      recentCases,
    ] = await Promise.all([
      prisma.case.count({ where: caseWhere }),
      hasCaseScope
        ? prisma.client.count({ where: { cases: { some: caseWhere } } })
        : prisma.client.count(),
      prisma.generatedDocument.count(
        hasCaseScope ? { where: { case: caseWhere } } : undefined
      ),
      prisma.uploadedEvidence.count(
        hasCaseScope ? { where: { case: caseWhere } } : undefined
      ),
      prisma.case.groupBy({
        by: ['status'],
        where: caseWhere,
        _count: { status: true },
      }),
      prisma.case.groupBy({
        by: ['clientRole'],
        where: caseWhere,
        _count: { clientRole: true },
      }),
      prisma.uploadedEvidence.groupBy({
        by: ['category'],
        where: hasCaseScope ? { case: caseWhere } : undefined,
        _count: { category: true },
      }),
      prisma.generatedDocument.groupBy({
        by: ['templateType'],
        where: hasCaseScope ? { case: caseWhere } : undefined,
        _count: { templateType: true },
      }),
      prisma.case.findMany({
        where: caseWhere,
        take: 5,
        orderBy: { updatedAt: 'desc' },
        include: {
          client: { select: { fullName: true, nric: true } },
        },
      }),
    ]);

    const statusBreakdown = groupedStatuses.map((item) => ({
      status: item.status,
      count: item._count.status,
    }));

    const clientRoleBreakdown = groupedClientRoles.map((item) => ({
      role: item.clientRole,
      count: item._count.clientRole,
    }));

    const evidenceBreakdown = groupedEvidenceCategories.map((item) => ({
      category: item.category,
      count: item._count.category,
    }));

    const documentTypeBreakdown = groupedDocumentTypes.map((item) => ({
      templateType: item.templateType,
      count: item._count.templateType,
    }));

    res.json({
      totalCases,
      totalClients,
      totalGeneratedDocs,
      totalEvidenceFiles,
      statusBreakdown,
      clientRoleBreakdown,
      evidenceBreakdown,
      documentTypeBreakdown,
      recentCases,
    });
  } catch (err) {
    next(err);
  }
});

export default router;

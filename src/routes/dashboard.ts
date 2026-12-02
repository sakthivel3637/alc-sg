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

    res.json({
      totalCases,
      totalClients,
      totalGeneratedDocs,
      totalEvidenceFiles,
      statusBreakdown,
      recentCases,
    });
  } catch (err) {
    next(err);
  }
});

export default router;

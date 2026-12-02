import { Prisma, UserRole } from '@prisma/client';
import type { AuthPayload } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from './prisma.js';

export function buildCaseAccessWhere(user: AuthPayload): Prisma.CaseWhereInput {
  if (user.role === UserRole.ADMIN) {
    return {};
  }
  return {
    OR: [{ createdById: user.userId }, { assignedSolicitorId: user.userId }],
  };
}

export async function assertCaseAccess(
  caseId: string,
  user: AuthPayload
): Promise<void> {
  const caseRecord = await prisma.case.findUnique({
    where: { id: caseId },
    select: { id: true, createdById: true, assignedSolicitorId: true },
  });

  if (!caseRecord) {
    throw new AppError('Case not found', 404);
  }

  if (
    user.role !== UserRole.ADMIN &&
    caseRecord.createdById !== user.userId &&
    caseRecord.assignedSolicitorId !== user.userId
  ) {
    throw new AppError('You do not have permission to access this case', 403);
  }
}

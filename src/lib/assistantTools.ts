import { CaseStatus, UserRole, type Prisma } from '@prisma/client';
import type { AuthPayload } from '../middleware/auth.js';
import { assertCaseAccess, buildCaseAccessWhere } from './caseAccess.js';
import type { OllamaToolDefinition } from './ollama.js';
import { prisma } from './prisma.js';

const VALID_CASE_STATUSES = Object.values(CaseStatus);

export const ASSISTANT_TOOLS: OllamaToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_cases_and_intake',
      description:
        'List all Cases & Client Intake records accessible to the current user, with optional status or keyword search.',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            description: 'Optional case status filter',
            enum: VALID_CASE_STATUSES,
          },
          search: {
            type: 'string',
            description:
              'Optional search term matching ourRef, client fullName, NRIC, or accidentLocation',
          },
          limit: {
            type: 'number',
            description: 'Maximum number of cases to return (default 50, max 100)',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_case_details',
      description:
        'Get full details of a specific case including client intake info, treatment, damages, disbursements, document checklist, uploaded evidence, and generated documents.',
      parameters: {
        type: 'object',
        properties: {
          caseIdentifier: {
            type: 'string',
            description: 'Case ID or Our Ref (e.g. MLC/2026/001r)',
          },
        },
        required: ['caseIdentifier'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_dashboard_summary',
      description:
        'Get dashboard overview: total accessible cases, breakdown by status, and the 5 most recently updated cases.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_clients',
      description:
        'List clients and their intake details (NRIC, contact info, prior claims, and linked case refs) accessible to the current user.',
      parameters: {
        type: 'object',
        properties: {
          search: {
            type: 'string',
            description: 'Optional search term matching client name, NRIC, email, or phone',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_directories',
      description:
        'List directory records: hospitals, insurers, and medical experts.',
      parameters: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            description: 'Which directory to list (default: all)',
            enum: ['all', 'hospitals', 'insurers', 'medical_experts'],
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_firm_settings',
      description:
        'Get MAGENDRAN LAW CHAMBERS firm settings (firm name, UEN, address, phone, fax, email, reference numbering).',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_staff_users',
      description:
        'List portal staff users and their roles (ADMIN only).',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
];

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function asLimit(value: unknown, fallback = 50, max = 100): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.min(Math.floor(value), max);
  }
  return fallback;
}

export async function executeAssistantTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  user: AuthPayload
): Promise<unknown> {
  switch (toolName) {
    case 'list_cases_and_intake': {
      const statusArg = asString(rawArgs.status);
      const search = asString(rawArgs.search);
      const limit = asLimit(rawArgs.limit, 50, 100);

      const accessWhere = buildCaseAccessWhere(user);
      const filters: Prisma.CaseWhereInput[] = [accessWhere];

      if (statusArg && VALID_CASE_STATUSES.includes(statusArg as CaseStatus)) {
        filters.push({ status: statusArg as CaseStatus });
      }

      if (search) {
        filters.push({
          OR: [
            { ourRef: { contains: search, mode: 'insensitive' } },
            { accidentLocation: { contains: search, mode: 'insensitive' } },
            { client: { fullName: { contains: search, mode: 'insensitive' } } },
            { client: { nric: { contains: search, mode: 'insensitive' } } },
          ],
        });
      }

      const [totalCount, cases] = await Promise.all([
        prisma.case.count({ where: { AND: filters } }),
        prisma.case.findMany({
          where: { AND: filters },
          take: limit,
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            ourRef: true,
            yourRef: true,
            status: true,
            accidentDate: true,
            accidentLocation: true,
            clientRole: true,
            clientVehicleNo: true,
            thirdPartyVehicleNo: true,
            diagnosis: true,
            updatedAt: true,
            client: {
              select: {
                fullName: true,
                nric: true,
                icType: true,
                mobilePhone: true,
                email: true,
              },
            },
            assignedSolicitor: {
              select: { fullName: true },
            },
            insurer: {
              select: { name: true },
            },
            hospital: {
              select: { name: true },
            },
            uploadedFiles: {
              select: { title: true, category: true, fileName: true },
            },
            generatedDocuments: {
              select: { templateType: true, version: true },
              orderBy: { createdAt: 'desc' },
            },
            damages: {
              select: { category: true, description: true, amount: true, toBeAssessed: true },
            },
            disbursements: {
              select: { description: true, amount: true },
            },
          },
        }),
      ]);

      return { totalCount, returnedCount: cases.length, cases };
    }

    case 'get_case_details': {
      const identifier = asString(rawArgs.caseIdentifier);
      if (!identifier) {
        return { error: 'caseIdentifier is required' };
      }

      const found = await prisma.case.findFirst({
        where: {
          OR: [
            { id: identifier },
            { ourRef: { equals: identifier, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      });

      if (!found) {
        return { error: `No case found matching "${identifier}"` };
      }

      await assertCaseAccess(found.id, user);

      const detail = await prisma.case.findUnique({
        where: { id: found.id },
        include: {
          client: true,
          assignedSolicitor: { select: { id: true, fullName: true, email: true, role: true } },
          createdBy: { select: { id: true, fullName: true, email: true } },
          insurer: true,
          hospital: true,
          medicalExpert: true,
          damages: { orderBy: { sortOrder: 'asc' } },
          disbursements: { orderBy: { sortOrder: 'asc' } },
          caseDocuments: { orderBy: { sortOrder: 'asc' } },
          uploadedFiles: {
            select: {
              id: true,
              title: true,
              category: true,
              fileName: true,
              uploadedAt: true,
            },
          },
          generatedDocuments: {
            select: {
              id: true,
              templateType: true,
              version: true,
              fileName: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
          },
        },
      });

      return detail;
    }

    case 'get_dashboard_summary': {
      const accessWhere = buildCaseAccessWhere(user);
      const [totalCases, grouped, recentCases] = await Promise.all([
        prisma.case.count({ where: accessWhere }),
        prisma.case.groupBy({
          by: ['status'],
          where: accessWhere,
          _count: { status: true },
        }),
        prisma.case.findMany({
          where: accessWhere,
          take: 5,
          orderBy: { updatedAt: 'desc' },
          select: {
            ourRef: true,
            status: true,
            accidentDate: true,
            client: { select: { fullName: true } },
            updatedAt: true,
          },
        }),
      ]);

      const countMap = new Map(grouped.map((g) => [g.status, g._count.status]));

      return {
        totalCases,
        byStatus: VALID_CASE_STATUSES.map((status) => ({
          status,
          count: countMap.get(status) ?? 0,
        })),
        recentCases,
      };
    }

    case 'list_clients': {
      const search = asString(rawArgs.search);
      const accessWhere = buildCaseAccessWhere(user);

      const where: Prisma.ClientWhereInput = {
        ...(user.role === UserRole.ADMIN ? {} : { cases: { some: accessWhere } }),
        ...(search
          ? {
              OR: [
                { fullName: { contains: search, mode: 'insensitive' } },
                { nric: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
                { mobilePhone: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };

      const clients = await prisma.client.findMany({
        where,
        take: 50,
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          fullName: true,
          nric: true,
          icType: true,
          mobilePhone: true,
          email: true,
          occupation: true,
          hasPriorClaim: true,
          cases: {
            where: accessWhere,
            select: { id: true, ourRef: true, status: true },
          },
        },
      });

      return { count: clients.length, clients };
    }

    case 'list_directories': {
      const category = asString(rawArgs.category) || 'all';
      const [hospitals, insurers, medicalExperts] = await Promise.all([
        category === 'all' || category === 'hospitals'
          ? prisma.hospital.findMany({ orderBy: { name: 'asc' } })
          : Promise.resolve(undefined),
        category === 'all' || category === 'insurers'
          ? prisma.insurer.findMany({ orderBy: { name: 'asc' } })
          : Promise.resolve(undefined),
        category === 'all' || category === 'medical_experts'
          ? prisma.medicalExpert.findMany({ orderBy: { name: 'asc' } })
          : Promise.resolve(undefined),
      ]);

      return {
        ...(hospitals ? { hospitals } : {}),
        ...(insurers ? { insurers } : {}),
        ...(medicalExperts ? { medicalExperts } : {}),
      };
    }

    case 'get_firm_settings': {
      const settings = await prisma.firmSettings.findUnique({
        where: { id: 'default' },
      });
      return settings || { message: 'Firm settings not configured yet.' };
    }

    case 'list_staff_users': {
      if (user.role !== UserRole.ADMIN) {
        return { error: 'Permission denied: only ADMIN users can view staff and roles.' };
      }
      const users = await prisma.user.findMany({
        orderBy: { fullName: 'asc' },
        select: {
          id: true,
          fullName: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      });
      return { count: users.length, users };
    }

    default:
      return { error: `Unknown tool: ${toolName}` };
  }
}

export async function gatherPortalContext(
  conversationText: string,
  user: AuthPayload
): Promise<Record<string, unknown>> {
  const q = conversationText.toLowerCase();
  const context: Record<string, unknown> = {};
  const accessWhere = buildCaseAccessWhere(user);

  // 1. Find any specific cases referenced by ourRef, client name, NRIC, vehicle number, or status
  const candidateCases = await prisma.case.findMany({
    where: accessWhere,
    take: 100,
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true,
      ourRef: true,
      status: true,
      clientVehicleNo: true,
      thirdPartyVehicleNo: true,
      client: {
        select: { fullName: true, nric: true },
      },
    },
  });

  const statusKeywords: Record<CaseStatus, string[]> = {
    NEW_INTAKE: ['new intake', 'new_intake'],
    WARRANT_SIGNED: ['warrant signed', 'warrant_signed'],
    MEDICALS_REQUESTED: ['medicals requested', 'medicals_requested'],
    MEDICALS_RECEIVED: ['medicals received', 'medicals_received'],
    LOD_SENT: ['lod sent', 'lod_sent', 'letter of demand sent'],
    NEGOTIATING: ['negotiating', 'negotiation'],
    SETTLED: ['settled', 'settlement'],
    CLOSED: ['closed'],
  };

  const matchedStatuses = VALID_CASE_STATUSES.filter((st) =>
    statusKeywords[st].some((kw) => q.includes(kw))
  );

  const matchedIds: string[] = [];
  for (const c of candidateCases) {
    const refMatch = c.ourRef && q.includes(c.ourRef.toLowerCase());
    const nricMatch = c.client.nric && q.includes(c.client.nric.toLowerCase());
    const vehMatch =
      (c.clientVehicleNo && q.includes(c.clientVehicleNo.toLowerCase())) ||
      (c.thirdPartyVehicleNo && q.includes(c.thirdPartyVehicleNo.toLowerCase()));
    const nameTokens = c.client.fullName
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    const nameMatch =
      q.includes(c.client.fullName.toLowerCase()) ||
      nameTokens.some((token) => new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(q));
    const statusMatch = matchedStatuses.includes(c.status);

    if (refMatch || nricMatch || vehMatch || nameMatch || statusMatch) {
      matchedIds.push(c.id);
      if (matchedIds.length >= 3) break;
    }
  }

  const tasks: Array<Promise<void>> = [];

  if (matchedIds.length > 0) {
    tasks.push(
      Promise.all(
        matchedIds.map((id) =>
          executeAssistantTool('get_case_details', { caseIdentifier: id }, user)
        )
      ).then((details) => {
        context.matchedCaseDetails = details;
      })
    );
  }

  // 2. Always include core portal snapshot so any broad or cross-module question is answered
  tasks.push(
    executeAssistantTool('get_dashboard_summary', {}, user).then((res) => {
      context.dashboardSummary = res;
    }),
    executeAssistantTool('list_cases_and_intake', { limit: 50 }, user).then((res) => {
      context.casesAndIntake = res;
    }),
    executeAssistantTool('list_clients', {}, user).then((res) => {
      context.clients = res;
    }),
    executeAssistantTool('list_directories', { category: 'all' }, user).then((res) => {
      context.directories = res;
    }),
    executeAssistantTool('get_firm_settings', {}, user).then((res) => {
      context.firmSettings = res;
    })
  );

  if (user.role === UserRole.ADMIN) {
    tasks.push(
      executeAssistantTool('list_staff_users', {}, user).then((res) => {
        context.staffUsers = res;
      })
    );
  }

  await Promise.all(tasks);
  return context;
}

import { Router } from 'express';
import { z } from 'zod';
import { authenticate, type AuthPayload } from '../middleware/auth.js';
import {
  chatWithAi,
  checkAiHealth,
  streamChatWithAi,
  type AiMessage,
} from '../lib/ai.js';
import { gatherPortalContext } from '../lib/assistantTools.js';

const router = Router();

const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(8000),
      })
    )
    .min(1)
    .max(30),
});

const SYSTEM_PROMPT = [
  'You are the AI Assistant for the MAGENDRAN LAW CHAMBERS RTA (Road Traffic Accident) Claims Portal.',
  'You can answer BOTH (1) questions about live records in the portal using the live records provided below, and (2) general questions about how the portal works using the Portal Guide below.',
  'Strictly stay within the scope of the MAGENDRAN LAW CHAMBERS RTA Claims Portal. If the user asks anything unrelated to this portal, its records, or its workflows (such as general knowledge, coding, or outside topics), politely decline and remind them you only assist with this portal.',
  'Never invent or guess case references, NRICs, dates, amounts, names, or statuses. If a requested record is not present or a status has 0 cases, state that clearly in plain language—never mention internal labels like "JSON" or "PORTAL DATA".',
  'Format lists and summaries cleanly using concise bullet points or numbered items.',
  '',
  'PORTAL GUIDE:',
  '- Pages: Dashboard (/), Cases & Intake (/cases, /cases/new, /cases/:id, /cases/:id/documents), Directories (/directories for Hospitals, Insurers, Medical Experts), Firm Settings (/settings), Staff & Roles (/users, ADMIN only).',
  '- Roles: ADMIN (full access to all cases, settings, staff), SOLICITOR and PARALEGAL (access to cases they created or are assigned to).',
  '- Case Statuses (8 stages from start to finish):',
  '  1. NEW_INTAKE (New Intake): Initial client & accident details have just been entered into the portal; onboarding is starting.',
  '  2. WARRANT_SIGNED (Warrant Signed): The client has signed the Warrant to Act authorizing MAGENDRAN LAW CHAMBERS to represent them.',
  '  3. MEDICALS_REQUESTED (Medicals Requested): Clinical Abstract / Medical Report requests (e.g., NUHS Form A) have been sent to the hospital or doctor.',
  '  4. MEDICALS_RECEIVED (Medicals Received): The hospital/specialist medical reports and MCs have been received and uploaded to the case.',
  '  5. LOD_SENT (LOD Sent): The Letter of Demand (including quantified General & Special Damages and Disbursements) has been sent to the third-party insurer.',
  '  6. NEGOTIATING (Negotiating): Active settlement discussions/offers are underway with the insurer.',
  '  7. SETTLED (Settled): A settlement amount has been agreed upon.',
  '  8. CLOSED (Closed): Final payout/disbursements are completed and the file is archived.',
  '- PDF Document Templates (generated from Cases -> Documents): THANK_YOU_LETTER, WARRANT_TO_ACT_AND_WARNING, CLINICAL_ABSTRACT_APPLICATION, MEDICAL_REPORT_REQUEST, LETTER_OF_DEMAND, NUHS_FORM_A, ONBOARDING_PACK.',
  '- Damage Categories: GENERAL_PAIN_SUFFERING, GENERAL_LOSS_OF_EARNING_CAPACITY, SPECIAL_MEDICAL_EXPENSES, SPECIAL_TRANSPORT_EXPENSES, SPECIAL_COST_OF_REPAIR, SPECIAL_LOSS_OF_INCOME (plus Disbursements).',
  '- Evidence Categories (Incoming Evidence Vault): MEDICAL_REPORT, MC, POLICE_REPORT, LTA_SEARCH, GIA_REPORT, OTHER.',
].join('\n');

async function buildConversationWithContext(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  user: AuthPayload
): Promise<AiMessage[]> {
  const recentUserText = messages
    .filter((m) => m.role === 'user')
    .slice(-3)
    .map((m) => m.content)
    .join('\n');
  const portalData = await gatherPortalContext(recentUserText, user);

  return [
    {
      role: 'system',
      content: `${SYSTEM_PROMPT}\n\nCurrent user role: ${user.role}\n\nLIVE RECORDS:\n${JSON.stringify(portalData)}`,
    },
    ...messages.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    })),
  ];
}

router.use(authenticate);

router.get('/health', async (_req, res, next) => {
  try {
    const health = await checkAiHealth();
    res.json(health);
  } catch (err) {
    next(err);
  }
});

router.post('/chat', async (req, res, next) => {
  try {
    const { messages } = chatRequestSchema.parse(req.body);
    const conversation = await buildConversationWithContext(messages, req.user!);
    const responseMsg = await chatWithAi(conversation);
    const reply =
      responseMsg.content?.trim() ||
      'I was unable to generate a response. Please try rephrasing your question.';
    res.json({ reply });
  } catch (err) {
    next(err);
  }
});

router.post('/chat/stream', async (req, res, next) => {
  try {
    const { messages } = chatRequestSchema.parse(req.body);
    const conversation = await buildConversationWithContext(messages, req.user!);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    try {
      for await (const chunk of streamChatWithAi(conversation)) {
        res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    } catch (streamErr) {
      const message =
        streamErr instanceof Error ? streamErr.message : 'Streaming failed';
      res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
    } finally {
      res.end();
    }
  } catch (err) {
    next(err);
  }
});

export default router;

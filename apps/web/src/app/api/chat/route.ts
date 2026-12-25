import { google } from '@ai-sdk/google';
import { convertToModelMessages, stepCountIs, streamText } from 'ai';
import {
  buildGenieSystemPrompt,
  createMcpToolsForUser,
  fetchGenieContext,
} from '@/lib/genie-mcp';

export const maxDuration = 60;

export async function POST(req: Request) {
  const authHeader = req.headers.get('authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    return new Response(JSON.stringify({ error: 'Missing Bearer token' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { messages } = await req.json();
  const rawApiUrl =
    process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
  const trimmedApiUrl = rawApiUrl.trim().replace(/\/+$/, '');
  const apiBaseUrl = /^https?:\/\//i.test(trimmedApiUrl)
    ? trimmedApiUrl
    : `https://${trimmedApiUrl}`;
  const modelName = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  const [ctx, mcp] = await Promise.all([
    fetchGenieContext(apiBaseUrl, token),
    createMcpToolsForUser(apiBaseUrl, token),
  ]);

  const result = streamText({
    model: google(modelName),
    system: buildGenieSystemPrompt(ctx),
    messages: convertToModelMessages(messages),
    tools: mcp.tools,
    stopWhen: stepCountIs(8),
    maxRetries: 2,
    onFinish: async () => {
      await mcp.close();
    },
  });

  return result.toUIMessageStreamResponse();
}

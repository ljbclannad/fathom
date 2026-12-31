import { Hono } from 'hono';
import { requireAdmin } from '../auth';
import { d1All, d1First, d1Run, fromBoolInt, getD1, nowIso, toBoolInt, toIsoOrNull } from '../dbD1';
import type {
  AppEnv,
  DigestTopItem,
  WebhookItem,
  WebhookProvider,
  WebhookTestResult,
  WebhookUpsertPayload,
} from '../types';

export const SUPPORTED_WEBHOOK_PROVIDERS = new Set<WebhookProvider>([
  'feishu',
  'generic',
  'slack',
  'discord',
]);

export interface WebhookSendOptions {
  fetchImpl?: typeof fetch;
  isTest?: boolean;
  digestDate?: string;
  itemCount?: number;
  mustReadCount?: number;
  topItems?: DigestTopItem[];
}

function truncateText(value: string, maxLen: number): string {
  if (value.length <= maxLen) {
    return value;
  }
  return `${value.slice(0, maxLen - 1)}…`;
}

export function normalizeWebhookProvider(provider: string | null | undefined): WebhookProvider {
  if (!provider || !provider.trim()) {
    throw new Error('Webhook provider is required');
  }
  const normalized = provider.trim().toLowerCase() as WebhookProvider;
  if (!SUPPORTED_WEBHOOK_PROVIDERS.has(normalized)) {
    throw new Error(
      `Unsupported webhook provider: ${provider}. Allowed values: feishu, generic, slack, discord`
    );
  }
  return normalized;
}

export function validateWebhookUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error('Webhook URL must not be blank');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid webhook URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use http or https scheme');
  }
  if (!parsed.hostname) {
    throw new Error('Webhook URL must include a valid host');
  }
  return parsed.toString();
}

export function buildWebhookPayload(
  providerRaw: string,
  title: string,
  markdownSummary: string,
  options: Omit<WebhookSendOptions, 'fetchImpl'> = {}
): Record<string, unknown> {
  const provider = normalizeWebhookProvider(providerRaw);
  const safeTitle = title?.trim() || 'Fathom Daily Digest';
  const safeSummary = markdownSummary?.trim() || '';

  const textParts = [safeTitle];
  if (options.digestDate) {
    textParts.push(
      `Date: ${options.digestDate} | Signals: ${options.itemCount ?? 0} | Must-Read: ${options.mustReadCount ?? 0}`
    );
  }
  if (safeSummary) {
    textParts.push('', safeSummary);
  }
  const plainText = textParts.join('\n');

  switch (provider) {
    case 'feishu':
      return {
        msg_type: 'text',
        content: {
          text: truncateText(plainText, 4000),
        },
      };
    case 'slack':
      return {
        text: truncateText(plainText, 3800),
      };
    case 'discord':
      return {
        content: truncateText(plainText, 1950),
      };
    case 'generic':
    default:
      return {
        event: options.isTest ? 'fathom.webhook.test' : 'fathom.digest',
        title: safeTitle,
        digestDate: options.digestDate ?? new Date().toISOString().slice(0, 10),
        itemCount: options.itemCount ?? 0,
        mustReadCount: options.mustReadCount ?? 0,
        summaryMarkdown: safeSummary,
        topItems: options.topItems ?? [],
        sentAt: new Date().toISOString(),
      };
  }
}

export async function sendWebhookPayload(
  provider: string,
  webhookUrl: string,
  title: string,
  markdownSummary: string,
  options: WebhookSendOptions = {}
): Promise<WebhookTestResult> {
  try {
    const validatedUrl = validateWebhookUrl(webhookUrl);
    const payload = buildWebhookPayload(provider, title, markdownSummary, options);
    const fetcher = options.fetchImpl ?? fetch;

    const response = await fetcher(validatedUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'User-Agent': 'FathomRadar/0.2 (+https://radar.manbangbang.com)',
      },
      body: JSON.stringify(payload),
    });

    const statusCode = response.status;
    const ok = statusCode >= 200 && statusCode < 300;
    let bodySnippet = '';
    try {
      const text = await response.text();
      bodySnippet = truncateText(text.trim(), 200);
    } catch {
      bodySnippet = '';
    }

    const message = ok
      ? bodySnippet
        ? `HTTP ${statusCode}: ${bodySnippet}`
        : `Delivered successfully (HTTP ${statusCode})`
      : `Webhook returned HTTP ${statusCode}${bodySnippet ? `: ${bodySnippet}` : ''}`;

    return { ok, statusCode, message };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, statusCode: 0, message };
  }
}

function mapWebhookRow(row: Record<string, unknown>): WebhookItem {
  return {
    id: Number(row.id),
    name: String(row.name),
    provider: String(row.provider) as WebhookProvider,
    webhookUrl: String(row.webhook_url),
    enabled: fromBoolInt(row.enabled),
    lastPushedAt: toIsoOrNull(row.last_pushed_at),
    lastStatus:
      row.last_status !== null && row.last_status !== undefined ? String(row.last_status) : null,
    lastError:
      row.last_error !== null && row.last_error !== undefined ? String(row.last_error) : null,
  };
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) {
    return null;
  }
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export const webhookRoutes = new Hono<AppEnv>();

webhookRoutes.use('*', requireAdmin);

webhookRoutes.get('/', async (c) => {
  const db = getD1(c.env);
  const rows = await d1All<Record<string, unknown>>(
    db,
    `SELECT id, name, provider, webhook_url, enabled, last_pushed_at, last_status, last_error
     FROM webhooks
     ORDER BY id ASC`
  );
  return c.json(rows.map((r) => mapWebhookRow(r)));
});

webhookRoutes.post('/', async (c) => {
  let body: WebhookUpsertPayload;
  try {
    body = (await c.req.json()) as WebhookUpsertPayload;
  } catch {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid JSON request body.' }, 400);
  }

  const name = body.name?.trim();
  if (!name) {
    return c.json({ error: 'BAD_REQUEST', message: 'Webhook name is required.' }, 400);
  }

  let provider: WebhookProvider;
  let webhookUrl: string;
  try {
    provider = normalizeWebhookProvider(body.provider);
    webhookUrl = validateWebhookUrl(body.webhookUrl);
  } catch (err) {
    return c.json(
      { error: 'BAD_REQUEST', message: err instanceof Error ? err.message : 'Invalid webhook configuration.' },
      400
    );
  }

  const enabled = body.enabled === undefined || body.enabled === null ? true : Boolean(body.enabled);
  const db = getD1(c.env);

  if (body.id !== undefined && body.id !== null) {
    const id = Number(body.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return c.json({ error: 'BAD_REQUEST', message: 'Invalid webhook id.' }, 400);
    }

    const updated = await d1First<Record<string, unknown>>(
      db,
      `UPDATE webhooks
       SET name = ?,
           provider = ?,
           webhook_url = ?,
           enabled = ?,
           updated_at = ?
       WHERE id = ?
       RETURNING id, name, provider, webhook_url, enabled, last_pushed_at, last_status, last_error`,
      [name, provider, webhookUrl, toBoolInt(enabled), nowIso(), id]
    );
    if (!updated) {
      return c.json({ error: 'NOT_FOUND', message: `Webhook not found: ${id}` }, 404);
    }
    return c.json(mapWebhookRow(updated), 200);
  }

  const timestamp = nowIso();
  const created = await d1First<Record<string, unknown>>(
    db,
    `INSERT INTO webhooks (name, provider, webhook_url, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     RETURNING id, name, provider, webhook_url, enabled, last_pushed_at, last_status, last_error`,
    [name, provider, webhookUrl, toBoolInt(enabled), timestamp, timestamp]
  );
  return c.json(mapWebhookRow(created as Record<string, unknown>), 201);
});

webhookRoutes.delete('/:id', async (c) => {
  const id = parsePositiveInt(c.req.param('id'));
  if (!id) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid webhook id.' }, 400);
  }

  const db = getD1(c.env);
  const deleted = await d1First<{ id: number }>(
    db,
    'DELETE FROM webhooks WHERE id = ? RETURNING id',
    [id]
  );
  if (!deleted) {
    return c.json({ error: 'NOT_FOUND', message: `Webhook not found: ${id}` }, 404);
  }
  return c.body(null, 204);
});

webhookRoutes.post('/:id/test', async (c) => {
  const id = parsePositiveInt(c.req.param('id'));
  if (!id) {
    return c.json({ error: 'BAD_REQUEST', message: 'Invalid webhook id.' }, 400);
  }

  const db = getD1(c.env);
  const row = await d1First<Record<string, unknown>>(
    db,
    `SELECT id, name, provider, webhook_url, enabled, last_pushed_at, last_status, last_error
     FROM webhooks
     WHERE id = ?
     LIMIT 1`,
    [id]
  );
  if (!row) {
    return c.json({ error: 'NOT_FOUND', message: `Webhook not found: ${id}` }, 404);
  }

  const webhook = mapWebhookRow(row);
  const title = `Fathom Webhook Test — ${webhook.name}`;
  const summary = `This is a test notification from **Fathom** to verify your \`${webhook.provider}\` webhook integration is reachable and properly formatted.`;
  const result = await sendWebhookPayload(webhook.provider, webhook.webhookUrl, title, summary, {
    isTest: true,
    digestDate: new Date().toISOString().slice(0, 10),
    itemCount: 1,
    mustReadCount: 1,
    topItems: [
      {
        itemId: 0,
        title: 'Fathom Connectivity Check',
        verdict: 'must_read',
        score: 95,
        oneLiner: 'Webhook connectivity verification',
        canonicalUrl: 'https://radar.manbangbang.com',
      },
    ],
  });

  const lastStatus = result.ok ? 'ok' : 'error';
  const lastError = result.ok ? null : truncateText(result.message, 500);

  const timestamp = nowIso();
  await d1Run(
    db,
    `UPDATE webhooks
     SET last_pushed_at = ?,
         last_status = ?,
         last_error = ?,
         updated_at = ?
     WHERE id = ?`,
    [timestamp, lastStatus, lastError, timestamp, id]
  );

  return c.json(result);
});

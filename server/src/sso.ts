import { db } from './db.js';
import { decryptSecret, encryptSecret } from './crypto.js';
import { env } from './env.js';
import { now } from './util.js';

export interface SsoConfig {
  workspaceId: string;
  enabled: boolean;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  allowCreate: boolean;
  allowedDomains: string[];
}

interface SsoRow {
  workspace_id: string;
  enabled: number;
  issuer: string;
  client_id: string;
  client_secret_enc: string | null;
  scopes: string;
  allow_create: number;
  allowed_domains: string;
  updated_at: number;
}

export function getSsoConfig(workspaceId: string): SsoConfig | null {
  const row = db.prepare('SELECT * FROM sso_configs WHERE workspace_id=?').get(workspaceId) as
    | SsoRow
    | undefined;
  if (!row) return null;
  return {
    workspaceId,
    enabled: Boolean(row.enabled),
    issuer: row.issuer,
    clientId: row.client_id,
    clientSecret: decryptSecret(row.client_secret_enc),
    scopes: row.scopes || 'openid email profile',
    allowCreate: Boolean(row.allow_create),
    allowedDomains: safeList(row.allowed_domains),
  };
}

function safeList(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function ssoSummary(workspaceId: string) {
  const config = getSsoConfig(workspaceId);
  const row = db.prepare('SELECT * FROM sso_configs WHERE workspace_id=?').get(workspaceId) as
    | SsoRow
    | undefined;
  return {
    enabled: Boolean(config?.enabled),
    issuer: config?.issuer ?? '',
    clientId: config?.clientId ?? '',
    hasSecret: Boolean(row?.client_secret_enc),
    scopes: config?.scopes ?? 'openid email profile',
    allowCreate: config?.allowCreate ?? true,
    allowedDomains: config?.allowedDomains ?? [],
    redirectUri: `${env.appOrigin || `http://localhost:${env.port}`}/api/auth/sso/callback`,
    updatedAt: row?.updated_at ?? null,
  };
}

export function saveSsoConfig(
  workspaceId: string,
  input: {
    enabled: boolean;
    issuer: string;
    clientId: string;
    clientSecret?: string;
    scopes: string;
    allowCreate: boolean;
    allowedDomains: string[];
  },
) {
  const existing = db
    .prepare('SELECT client_secret_enc FROM sso_configs WHERE workspace_id=?')
    .get(workspaceId) as { client_secret_enc: string | null } | undefined;
  let secretEnc = existing?.client_secret_enc ?? null;
  if (input.clientSecret !== undefined) {
    secretEnc = input.clientSecret.trim() ? encryptSecret(input.clientSecret.trim()) : null;
  }
  db.prepare(
    `INSERT INTO sso_configs
      (workspace_id,enabled,issuer,client_id,client_secret_enc,scopes,allow_create,allowed_domains,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(workspace_id) DO UPDATE SET
       enabled=excluded.enabled, issuer=excluded.issuer, client_id=excluded.client_id,
       client_secret_enc=excluded.client_secret_enc, scopes=excluded.scopes,
       allow_create=excluded.allow_create, allowed_domains=excluded.allowed_domains,
       updated_at=excluded.updated_at`,
  ).run(
    workspaceId,
    input.enabled ? 1 : 0,
    input.issuer.trim().replace(/\/+$/, ''),
    input.clientId.trim(),
    secretEnc,
    input.scopes.trim() || 'openid email profile',
    input.allowCreate ? 1 : 0,
    JSON.stringify(input.allowedDomains.map((domain) => domain.toLowerCase().trim()).filter(Boolean)),
    now(),
  );
  return ssoSummary(workspaceId);
}

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_endpoint_auth_methods_supported?: string[];
}

export async function fetchDiscovery(issuer: string): Promise<OidcDiscovery> {
  const base = issuer.replace(/\/+$/, '');
  const res = await fetch(`${base}/.well-known/openid-configuration`, {
    signal: AbortSignal.timeout(15_000),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`OIDC discovery failed (${res.status})`);
  const data = (await res.json()) as Partial<OidcDiscovery>;
  if (!data.authorization_endpoint || !data.token_endpoint || !data.jwks_uri) {
    throw new Error('OIDC discovery document is missing required endpoints');
  }
  return {
    issuer: data.issuer || base,
    authorization_endpoint: data.authorization_endpoint,
    token_endpoint: data.token_endpoint,
    jwks_uri: data.jwks_uri,
    token_endpoint_auth_methods_supported: data.token_endpoint_auth_methods_supported,
  };
}

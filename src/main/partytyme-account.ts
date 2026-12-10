import { randomBytes } from 'node:crypto';
import type { PartyTymeSong, PartyTymeStatus } from '../domain/partytyme';
import { KaraFunSessionVaultError, type KaraFunRememberedSession, type KaraFunSessionStore } from './karafun-session-vault';
import { parseProviderCredentials, validProviderCredentials, type ProviderCredentials, type ProviderCredentialStore, type ProviderReauthenticationStore } from './provider-credentials';
export const PARTY_TYME_SITE = 'https://www.partytymestreaming.com';
export const PARTY_TYME_API = 'https://api-ott.partytymestreaming.com';
const GUEST_PREMIUM_PROOF_MS = 2 * 60_000;
const GUEST_PREMIUM_RETRY_MS = 30_000;
type ObjectValue = Record<string, unknown>;
const object = (v: unknown): v is ObjectValue => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 500): v is string => typeof v === 'string' && !!v.trim() && v.length <= max && !/[\x00-\x1f\x7f]/.test(v);
export const partyTymeId = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{0,11}$/.test(v);
export class PartyTymeError extends Error {
    constructor(readonly code: 'unavailable' | 'invalid-response' | 'credentials' | 'expired' | 'not-entitled' | 'cancelled') {
        super({
            unavailable: 'Party Tyme could not be reached. Check the connection and retry.', 'invalid-response': 'Party Tyme returned an unsupported response. Reconnect or retry later.',
            credentials: 'Party Tyme did not accept the saved username and password. Choose credentials for the consumer Party Tyme Karaoke service.',
            expired: 'Sign in to Party Tyme in Sources before playing this recording.', 'not-entitled': 'An active Party Tyme consumer Premium subscription is required for this playback connection.', cancelled: 'Party Tyme connection was cancelled.'
        }[code]);
        this.name = 'PartyTymeError';
    }
}
export type PartyTymeMaterial = {
    authToken: string;
    version: string;
    clientToken?: string;
};
export type PartyTymeAuthorization = {
    url: string;
    contentKey: string;
    revision: number;
    accountScope: string;
};
export function partyTymeCredentials(raw: string): ProviderCredentials {
    try { return parseProviderCredentials(raw); } catch { throw new PartyTymeError('credentials'); }
}
export async function partyTymeBody(response: Response, limit: number, signal: AbortSignal): Promise<string> {
    if (!response.ok || !response.body) {
        void response.body?.cancel().catch(() => {
        });
        throw new PartyTymeError('unavailable');
    }
    const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
    let body = '', bytes = 0, finished = false;
    const cancel = () => {
        void reader.cancel().catch(() => {
        });
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
        for (;;) {
            signal.throwIfAborted();
            const part = await reader.read();
            if (part.done)
                break;
            bytes += part.value.byteLength;
            if (bytes > limit)
                throw new PartyTymeError('invalid-response');
            body += decoder.decode(part.value, { stream: true });
        }
        signal.throwIfAborted();
        finished = true;
        return body + decoder.decode();
    }
    finally {
        signal.removeEventListener('abort', cancel);
        if (!finished)
            cancel();
        reader.releaseLock();
    }
}
function material(value: unknown): PartyTymeMaterial {
    if (!object(value) || Object.keys(value).some(k => !['authToken', 'version', 'clientToken'].includes(k)) || !text(value.authToken, 4096) ||
        !text(value.version, 20) || !/^\d+(?:\.\d+){0,2}$/.test(value.version) || value.clientToken !== undefined && !text(value.clientToken, 2048))
        throw new PartyTymeError('invalid-response');
    return {
        authToken: value.authToken, version: value.version, ...(value.clientToken ? { clientToken: value.clientToken as string } : {})
    };
}
export function partyTymeSongs(value: unknown): PartyTymeSong[] {
    if (!object(value) || !Array.isArray(value.objects) || value.objects.length > 1000)
        throw new PartyTymeError('invalid-response');
    const seen = new Set<string>();
    return value.objects.flatMap(item => {
        if (!object(item) || item.type !== 'video' || !partyTymeId(item.id) || !text(item.name))
            return [];
        if (seen.has(item.id))
            return [];
        seen.add(item.id);
        // In this catalog "actors" are songwriters, not the original artist.
        // The provider's explicit Made Popular By credit is the verified artist.
        const credit = typeof item.short_description === 'string' ? /^Made Popular By (.+)$/i.exec(item.short_description.trim()) : null;
        const duration = Number(item.duration);
        return [{
                videoId: item.id, title: item.name.trim(), artist: credit?.[1].trim().slice(0, 500) ?? '',
                durationSeconds: Number.isFinite(duration) && duration > 0 && duration <= 86400 ? duration : null, explicit: null
            }];
    }).slice(0, 100);
}

/** Normalize locally for a strict artist-and-title comparison after fallback search. */
function searchTokens(value: string): string[] {
    return value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')
        .replace(/['’]/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
/** Parse a narrow literal supplied by the provider; never evaluate remote JavaScript. */
export function partyTymeProgressive(script: string): {
    url: string;
    contentKey: string;
} {
    const match = /playerSources\.progressive\s*=\s*\[\s*\{\s*url\s*:\s*(['"])(https:\/\/[^'"\s\\]+)\1\s*,\s*mimetype\s*:\s*['"]video\/mp4['"]\s*\}\s*\]/.exec(script);
    if (!match)
        throw new PartyTymeError('invalid-response');
    const url = new URL(match[2]);
    if (url.origin !== 'https://cdnapisec.kaltura.com' || url.username || url.password || url.hash ||
        !/^\/p\/513551\/sp\/51355100\/playManifest\/entryId\/[a-zA-Z0-9_]+\/format\/url\/protocol\/https\/.+\/a\.mp4$/.test(url.pathname))
        throw new PartyTymeError('invalid-response');
    return { url: url.href, contentKey: url.origin + url.pathname };
}
export class PartyTymeAccount {
    private current: PartyTymeStatus = { state: 'disconnected', revision: 0, persistence: 'memory-only', premium: false };
    private live: PartyTymeMaterial | null = null;
    private scope: string | null = null;
    private pending: Promise<PartyTymeStatus> | null = null;
    private controller: AbortController | null = null;
    private listeners = new Set<(status: PartyTymeStatus) => void>();
    private guestPremiumUntil = 0;
    private guestPremiumCheckAt = 0;
    private guestPremiumRefresh: Promise<void> | null = null;
    constructor(private readonly deps: {
        fetch?: typeof fetch;
        vault?: KaraFunSessionStore;
        credentials?: ProviderCredentialStore;
        reauthentication?: ProviderReauthenticationStore;
        timeoutMs?: number;
        clock?: () => number;
    } = {}) {
    }
    status(): PartyTymeStatus {
        return { ...this.current };
    }
    revision(): number {
        return this.current.revision;
    }
    accountScope(): string | null {
        return this.live && this.current.state === 'connected' ? this.scope : null;
    }
    /** A connected session alone cannot establish a current paid plan for guests. */
    guestPremiumAvailable(): boolean {
        if (!this.accountScope()) return false;
        const now = this.now();
        if (now >= this.guestPremiumCheckAt && !this.guestPremiumRefresh) {
            const revision = this.revision();
            const refresh = this.guarded((record, signal) => this.validate(record, signal), AbortSignal.timeout(6000)).then(premium => {
                if (revision !== this.revision()) return;
                this.recordGuestPremium(premium);
                if (premium !== this.current.premium) this.publish({ premium });
            }, () => {
                if (revision === this.revision()) this.guestPremiumCheckAt = this.now() + GUEST_PREMIUM_RETRY_MS;
            }).finally(() => {
                if (this.guestPremiumRefresh === refresh) this.guestPremiumRefresh = null;
            });
            this.guestPremiumRefresh = refresh;
        }
        return this.current.premium && now < this.guestPremiumUntil;
    }
    private now(): number {
        return this.deps.clock?.() ?? performance.now();
    }
    private recordGuestPremium(premium: boolean): void {
        const proofEnd = this.now() + GUEST_PREMIUM_PROOF_MS;
        this.guestPremiumUntil = premium ? proofEnd : 0;
        // Refresh before the current proof expires so an ordinary renewal does not flicker in guest search.
        this.guestPremiumCheckAt = premium ? proofEnd - GUEST_PREMIUM_RETRY_MS : proofEnd;
    }
    subscribe(callback: (status: PartyTymeStatus) => void): () => void {
        this.listeners.add(callback);
        return () => this.listeners.delete(callback);
    }
    private publish(value: Partial<PartyTymeStatus>): void {
        this.current = { ...this.current, message: undefined, ...value, revision: this.current.revision + 1 };
        for (const fn of this.listeners)
            try {
                fn(this.status());
            }
            catch {
            }
    }
    private signal(signal?: AbortSignal): AbortSignal {
        return AbortSignal.any([AbortSignal.timeout(this.deps.timeoutMs ?? 30000), ...(signal ? [signal] : [])]);
    }
    private async get(url: string, signal: AbortSignal, limit: number): Promise<string> {
        try {
            return await partyTymeBody(await (this.deps.fetch ?? fetch)(url, {
                redirect: 'error', credentials: 'omit', signal,
                headers: {
                    'User-Agent': 'TheProperVolumeKaraokeBooth (consumer account connection)', Referer: PARTY_TYME_SITE + '/', Accept: '*/*'
                }
            }), limit, signal);
        }
        catch (error) {
            throw error instanceof PartyTymeError ? error : new PartyTymeError(signal.aborted ? 'cancelled' : 'unavailable');
        }
    }
    private async api(action: 'authenticate' | 'getconfiguration' | 'search', params: Record<string, string>, record: Partial<PartyTymeMaterial>, signal: AbortSignal): Promise<ObjectValue> {
        const values = new URLSearchParams({
            version: record.version ?? '12.0', device_type: 'desktop', platform: 'web', partner: 'internal', language: 'en', connection: 'wifi', timestamp: String(Math.floor(Date.now() / 1000)), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...(record.authToken ? { auth_token: record.authToken } : {}), ...(record.clientToken ? { cs_auth_token: record.clientToken } : {}), ...params
        });
        let body: string;
        try {
            const response = await (this.deps.fetch ?? fetch)(PARTY_TYME_API + '/' + action, {
                method: 'POST', redirect: 'error', credentials: 'omit', signal,
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded', Referer: PARTY_TYME_SITE + '/', Origin: PARTY_TYME_SITE
                }, body: values.toString()
            });
            if ([401, 403].includes(response.status)) {
                void response.body?.cancel().catch(() => {
                });
                throw new PartyTymeError(action === 'authenticate' ? 'credentials' : response.status === 401 ? 'expired' : 'unavailable');
            }
            body = await partyTymeBody(response, 2 * 1024 * 1024, signal);
        }
        catch (error) {
            throw error instanceof PartyTymeError ? error : new PartyTymeError(signal.aborted ? 'cancelled' : 'unavailable');
        }
        let value: unknown;
        try {
            value = JSON.parse(body);
        }
        catch {
            throw new PartyTymeError('invalid-response');
        }
        if (!object(value))
            throw new PartyTymeError('invalid-response');
        if (value.error)
            throw new PartyTymeError(action === 'authenticate' ? 'credentials' : 'expired');
        return value;
    }
    private async validate(record: PartyTymeMaterial, signal: AbortSignal): Promise<boolean> {
        const data = await this.api('getconfiguration', {}, record, signal);
        const user = Array.isArray(data.objects) ? data.objects.find(value => object(value) && value.type === 'user') : null;
        if (!object(user) || !text(user.user_permission, 1000))
            throw new PartyTymeError('expired');
        return user.user_permission.split(',').map(value => value.trim()).includes('PR');
    }
    private async authenticate(credentials: ProviderCredentials, signal: AbortSignal): Promise<{ record: PartyTymeMaterial; premium: boolean }> {
        if (!validProviderCredentials(credentials)) throw new PartyTymeError('credentials');
        const html = await this.get(PARTY_TYME_SITE + '/', signal, 1024 * 1024);
        const block = /<script[^>]*data-drupal-selector=['"]drupal-settings-json['"][^>]*>([\s\S]*?)<\/script>/i.exec(html);
        let config: unknown;
        try { config = block && JSON.parse(block[1]); } catch { throw new PartyTymeError('invalid-response'); }
        const options = object(config) && object(config.codesbasePublic) && object(config.codesbasePublic.options) ? config.codesbasePublic.options : null;
        if (!options || options.api !== PARTY_TYME_API || !text(options.version, 20)) throw new PartyTymeError('invalid-response');
        // Match the consumer form's encoding, including passwords with + or @.
        const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
        const configRecord = { version: options.version, ...(text(options.cs_auth_token, 2048) ? { clientToken: options.cs_auth_token } : {}) };
        signal.throwIfAborted();
        const reply = await this.api('authenticate', { username: encode(credentials.username), password: encode(credentials.password) }, configRecord, signal);
        const record = material({ ...configRecord, authToken: reply.auth_token });
        return { record, premium: await this.validate(record, signal) };
    }
    private async saveSession(record: PartyTymeMaterial, accountScope: string, signal: AbortSignal): Promise<boolean> {
        try {
            return await this.deps.vault?.save({ sessionKey: Buffer.from(JSON.stringify(record)).toString('base64url'), accountScope }, signal) ?? false;
        } catch { return false; }
    }
    private useSession(record: PartyTymeMaterial, scope: string, premium: boolean, remembered: boolean, retrySavedSignIn = remembered): void {
        this.live = record;
        this.scope = scope;
        this.guestPremiumRefresh = null;
        this.recordGuestPremium(premium);
        this.publish({ state: 'connected', premium, persistence: remembered ? 'os-protected' : 'memory-only', retrySavedSignIn, reauthenticationRequired: false });
    }
    private start(work: (signal: AbortSignal, current: () => boolean) => Promise<void>, reconnect: boolean): Promise<PartyTymeStatus> {
        if (this.pending) return this.pending;
        const controller = new AbortController();
        this.controller = controller;
        this.live = null;
        this.scope = null;
        const retrySavedSignIn = this.current.retrySavedSignIn;
        this.publish({ state: 'connecting', premium: false, persistence: 'memory-only', retrySavedSignIn });
        const revision = this.revision();
        const current = () => !controller.signal.aborted && this.revision() === revision;
        const operation = (async () => {
            try {
                await work(controller.signal, current);
            } catch (error) {
                if (current()) {
                    const code = error instanceof PartyTymeError ? error.code : undefined;
                    this.publish({
                        state: code === 'expired' ? 'expired' : 'disconnected', premium: false,
                        retrySavedSignIn: reconnect ? retrySavedSignIn : code !== 'credentials' && code !== 'expired',
                        message: code === 'cancelled' ? new PartyTymeError('unavailable').message : error instanceof PartyTymeError ? error.message :
                            'Saved Party Tyme sign-in could not be opened. Unlock secure storage or reconnect in Sources.'
                    });
                }
            } finally {
                if (this.controller === controller) this.controller = null;
            }
            return this.status();
        })();
        this.pending = operation;
        void operation.finally(() => { if (this.pending === operation) this.pending = null; });
        return operation;
    }
    /** A selected file is read by main; the verified password is remembered only with OS encryption. */
    connect(credentials: ProviderCredentials): Promise<PartyTymeStatus> {
        return this.start(async (signal, current) => {
            const { record, premium } = await this.authenticate(credentials, this.signal(signal));
            if (!current()) return;
            const scope = randomBytes(32).toString('hex');
            // Replace the old account only after the new credentials have been accepted.
            const rememberingCredentials = this.deps.credentials?.save({ ...credentials, accountScope: scope }, signal).catch(() => false);
            const rememberedSession = await this.saveSession(record, scope, signal);
            const rememberedCredentials = await rememberingCredentials ?? false;
            if (!current()) {
                if (rememberedSession) void this.deps.vault?.clear(scope).catch(() => {});
                if (rememberedCredentials) void this.deps.credentials?.clear(scope).catch(() => {});
                return;
            }
            // Avoid silently reconnecting to a previous account if its replacement could not be saved.
            if (!rememberedSession) await this.deps.vault?.clear().catch(() => {});
            if (!current()) return;
            if (!rememberedCredentials) await this.deps.credentials?.clear().catch(() => {});
            if (!current()) return;
            await this.deps.reauthentication?.clear().catch(() => {});
            if (current()) this.useSession(record, scope, premium, rememberedSession || rememberedCredentials);
        }, true);
    }
    restore(): Promise<PartyTymeStatus> {
        if (this.live || !this.deps.vault && !this.deps.credentials && !this.deps.reauthentication) return Promise.resolve(this.status());
        return this.start(async (signal, current) => {
            let expired = false;
            let saved: KaraFunRememberedSession | null | undefined;
            try { saved = await this.deps.vault?.load(signal); }
            catch (error) {
                if (!(error instanceof KaraFunSessionVaultError) || error.code !== 'invalid-data') throw error;
            }
            if (!current()) return;
            if (saved) {
                try {
                    const record = material(JSON.parse(Buffer.from(saved.sessionKey, 'base64url').toString('utf8')));
                    const premium = await this.validate(record, this.signal(signal));
                    if (!current()) return;
                    await this.deps.reauthentication?.clear().catch(() => {});
                    if (current()) this.useSession(record, saved.accountScope, premium, true);
                    return;
                } catch (error) {
                    if (!(error instanceof PartyTymeError) || error.code !== 'expired') throw error;
                    expired = true;
                }
            }
            if (!current()) return;
            const credentials = await this.deps.credentials?.load(signal);
            if (!current()) return;
            // Never try an older saved password after an interrupted explicit account change.
            if (!credentials || saved && saved.accountScope !== credentials.accountScope) {
                if (expired) await this.deps.reauthentication?.require().catch(() => {});
                const required = expired || !!await this.deps.reauthentication?.required();
                if (current()) this.publish({
                    state: required ? 'expired' : 'disconnected', retrySavedSignIn: false, reauthenticationRequired: required,
                    message: required ? 'Sign in to Party Tyme again.' : undefined
                });
                return;
            }
            let renewed: Awaited<ReturnType<PartyTymeAccount['authenticate']>>;
            try { renewed = await this.authenticate(credentials, this.signal(signal)); }
            catch (error) {
                if (current() && error instanceof PartyTymeError && error.code === 'credentials') {
                    // Stop automatic password retries after the provider rejects the saved login.
                    const mark = this.deps.reauthentication?.require().catch(() => {});
                    await this.deps.credentials?.clear(credentials.accountScope).catch(() => {});
                    if (saved && current()) await this.deps.vault?.clear(saved.accountScope).catch(() => {});
                    await mark;
                    if (current()) this.publish({ state: 'expired', premium: false, retrySavedSignIn: false, reauthenticationRequired: true, message: error.message });
                }
                throw error;
            }
            if (!current()) return;
            const { record, premium } = renewed;
            const remembered = await this.saveSession(record, credentials.accountScope, signal);
            if (!current()) {
                if (remembered) void this.deps.vault?.clear(credentials.accountScope).catch(() => {});
                return;
            }
            await this.deps.reauthentication?.clear().catch(() => {});
            if (current()) this.useSession(record, credentials.accountScope, premium, true);
        }, false);
    }
    async disconnect(): Promise<PartyTymeStatus> {
        this.controller?.abort();
        this.pending = null;
        this.live = null;
        this.scope = null;
        // Queue forgetting before a new connection can publish its own vault entries.
        const clear = Promise.all([this.deps.vault?.clear(), this.deps.credentials?.clear(), this.deps.reauthentication?.clear()]);
        this.publish({ state: 'disconnected', premium: false, persistence: 'memory-only', retrySavedSignIn: false, reauthenticationRequired: false });
        const revision = this.revision();
        try { await clear; }
        catch {
            if (revision === this.revision()) this.publish({ message: 'Signed out for this launch. Saved sign-in could not be removed.', retrySavedSignIn: true });
        }
        return this.status();
    }
    close(): void {
        this.controller?.abort();
        this.pending = null;
        this.live = null;
        this.scope = null;
        this.publish({ state: 'disconnected', premium: false, reauthenticationRequired: false });
    }
    private async guarded<T>(work: (record: PartyTymeMaterial, signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
        const record = this.live, revision = this.revision();
        if (!record)
            throw new PartyTymeError('expired');
        try {
            const result = await work(record, this.signal(signal));
            if (revision !== this.revision() || record !== this.live)
                throw new PartyTymeError('expired');
            return result;
        }
        catch (error) {
            if (error instanceof PartyTymeError && error.code === 'expired' && revision === this.revision()) {
                this.live = null;
                this.scope = null;
                void this.deps.reauthentication?.require().catch(() => {});
                this.publish({ state: 'expired', premium: false, reauthenticationRequired: true });
                // Renew the account separately. The failed operation still needs a fresh user request.
                if (this.deps.credentials) void this.restore();
            }
            throw error;
        }
    }
    search(query: string, signal?: AbortSignal): Promise<PartyTymeSong[]> {
        if (typeof query !== 'string' || query.trim().length < 2 || query.length > 200 || /[\x00-\x1f\x7f]/.test(query))
            return Promise.resolve([]);
        return this.guarded(async (record, combined) => {
            const search = async (key: string) => partyTymeSongs(await this.api('search', { key, object_type: 'video', video_type: 'non_episode', start: '0', max: '100' }, record, combined));
            const exact = await search(query.trim());
            if (exact.length) return exact;
            // The consumer catalog often searches one metadata field at a time.
            // A full "artist title" query can otherwise hide a known recording.
            // Retry at most once, only after a successful empty exact search, and
            // retain only candidates matching every query token across both fields.
            const tokens = searchTokens(query);
            if (tokens.length < 2 || tokens.length > 20) return exact;
            const term = [...tokens].sort((a, b) => b.length - a.length)[0];
            if (term.length < 3) return exact;
            combined.throwIfAborted();
            const candidates = await search(term);
            return candidates.filter(song => {
                const fields = searchTokens(`${song.artist} ${song.title}`);
                return tokens.every(token => fields.some(field => field.startsWith(token)));
            });
        }, signal);
    }
    requestMedia(videoId: string, signal?: AbortSignal): Promise<PartyTymeAuthorization> {
        if (!partyTymeId(videoId))
            throw new PartyTymeError('invalid-response');
        const revision = this.revision();
        return this.guarded(async (record, combined) => {
            const premium = await this.validate(record, combined);
            if (revision !== this.revision() || record !== this.live)
                throw new PartyTymeError('expired');
            if (!premium) {
                this.recordGuestPremium(false);
                if (this.current.premium)
                    this.publish({ premium: false });
                throw new PartyTymeError('not-entitled');
            }
            if (this.current.premium) this.recordGuestPremium(true);
            const result = await this.api('search', { id: videoId, object_type: 'video' }, record, combined);
            const song = Array.isArray(result.objects) && result.objects.find(item => object(item) && item.id === videoId && item.type === 'video');
            if (!object(song) || song.drm !== 'false' && song.drm !== false)
                throw new PartyTymeError('not-entitled');
            const params = new URLSearchParams({
                version: record.version, auth_token: record.authToken, ...(record.clientToken ? { cs_auth_token: record.clientToken } : {}), device_type: 'desktop', platform: 'web', partner: 'internal', language: 'en', permissions: 'PR', id: videoId, div_id: 'video_player', mute: 'true', image_width: '1280', content_page_url: encodeURIComponent(PARTY_TYME_SITE + '/node/' + videoId), timestamp: String(Math.floor(Date.now() / 1000))
            });
            const source = partyTymeProgressive(await this.get(PARTY_TYME_API + '/embeddedVideoPlayer?' + params.toString(), combined, 512 * 1024));
            return { ...source, revision: this.revision(), accountScope: this.scope! };
        }, signal);
    }
}

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('.', import.meta.url));
const configDirectory = join(homedir(), '.config', 'deskdive');
const adapters = JSON.parse(readFileSync(new URL('./adapters.json', import.meta.url), 'utf8'));
const emit = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const elapsed = (start) => Math.round((performance.now() - start) * 10) / 10;
const configValue = (section, key) => section.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"\\r\\n]+)"`, 'm'))?.[1];

async function topBilling() {
    const settings = process.env;
    const configured = [settings.PETALDESK_TOP_BILLING_URL, settings.PETALDESK_TOP_BILLING_MODEL, settings.PETALDESK_TOP_BILLING_KEY];
    if (configured.some(Boolean)) {
        if (!configured.every(Boolean)) throw new Error('Complete all three Top Billing environment variables to enable planning.');
        return { endpoint: chatEndpoint(configured[0]), model: configured[1], key: configured[2] };
    }
    const config = await readFile(join(configDirectory, 'deskdive.toml'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') throw new Error('Use a supported offline command or configure Top Billing for natural-language planning.');
        throw new Error('Could not read the existing DeskDive configuration.');
    });
    const provider = config.match(/^\[providers\.topbilling\]\s*\r?\n([\s\S]*?)(?=^\[|(?![\s\S]))/m)?.[1] ?? '';
    const endpoint = chatEndpoint(configValue(provider, 'endpoint'));
    const brainModel = config.match(/^brain\s*=\s*\{\s*provider\s*=\s*"topbilling"\s*,\s*model\s*=\s*"([^"]+)"/m)?.[1];
    const model = brainModel ?? configValue(provider, 'model');
    const name = configValue(provider, 'credential_name') ?? 'topbilling';
    const variable = configValue(provider, 'api_key_env') ?? name;
    let key = process.env[variable]?.trim();
    if (!key) {
        const credentials = await readFile(join(configDirectory, 'env'), 'utf8');
        const line = credentials.split(/\r?\n/).find((entry) => entry.split('=', 1)[0].trim() === name);
        key = line?.slice(line.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
    }
    if (!model || !key) throw new Error('The existing Top Billing route is unavailable.');
    return { endpoint, model, key };
}

function chatEndpoint(base) {
    let endpoint;
    try { endpoint = new URL(base); } catch { throw new Error('Configure a valid Top Billing API base URL.'); }
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        throw new Error('The Top Billing API base URL must use HTTPS and omit credentials or query parameters.');
    }
    endpoint.pathname = endpoint.pathname.replace(/\/$/, '') + '/chat/completions';
    return endpoint;
}

const plannerInstructions = `Return a single JSON object with key steps. Use [] if unsupported.
The desktop workflow supports Calculator Standard mode, a new unsaved blank Notepad tab, and these desktop adapters:
${Object.entries(adapters).map(([id, app]) => `${id}: ${app.description}. Actions: ${Object.keys(app.actions).join(', ')}.`).join('\n')}
Use operations {"op":"open","app":"calculator"|"notepad"|adapter ID}, {"op":"calculate","left":50,"operator":"+","right":60},
{"op":"set","text":"literal"}, {"op":"append","text":"literal"}, {"op":"replace","from":"literal","text":"literal"},
{"op":"assert","text":"exact editor contents or integer result"}, or {"op":"control","action":"action ID from the current adapter"}.
Use integer +, -, or * with nonnegative operands up to 999999.
Use open once for each app when first needed. Output the complete sequence, including all requested changes in order.
Use set, append, replace only in Notepad. Preserve literal text, spaces, newlines and punctuation.
Never invent requested text, execute commands, open files, save, or operate on other apps.
When a request revises interrupted instructions, output the revised complete sequence.
Substitute new values directly. Do not perform superseded actions just to undo them.
Requests that require any other operation are unsupported.`;

async function planWithTopBilling(text, previous, signal) {
    const { endpoint, model, key } = await topBilling();
    const messages = [{ role: 'system', content: plannerInstructions }];
    messages.push({ role: 'user', content: previous
        ? JSON.stringify({ interruptedRequests: previous, reviseWith: text })
        : text });
    const requestStart = performance.now();
    const response = await fetch(endpoint, {
        method: 'POST', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false }),
    });
    const headersMs = elapsed(requestStart);
    if (!response.ok) throw new Error(`Top Billing returned HTTP ${response.status}.`);
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('Top Billing returned no workflow.');
    let plan;
    try { plan = JSON.parse(content.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, '')); }
    catch { throw new Error('Top Billing returned an invalid workflow. No desktop actions were taken.'); }
    return { steps: plan?.steps, headersMs, model };
}

const arithmetic = /^(?:please\s+)?(?:open\s+(?:the\s+)?calculator(?:\s*,?\s*(?:and|then)\s+|,\s*)|(?:in\s+)?calculator[:,]?\s+)(?:(?:do|calculate|compute|evaluate|enter|show)\s+)?(\d{1,6})\s*(\+|-|\*|×|plus|minus|times)\s*(\d{1,6})\s*[=.!?]?$/i;
const operators = { '+': 'plusButton', '-': 'minusButton', '*': 'multiplyButton' };
const names = { plus: '+', minus: '-', times: '*', '×': '*' };

function localPlan(text) {
    const match = text.match(arithmetic);
    if (match) {
        const operator = match[2].toLowerCase();
        return [{ op: 'open', app: 'calculator' },
            { op: 'calculate', left: Number(match[1]), operator: names[operator] ?? operator, right: Number(match[3]) }];
    }
    const stopwatch = text.match(/^(?:open clock and )?(start|pause|reset)(?:,? then (start|pause|reset))?(?:,? then (start|pause|reset))? (?:the )?stopwatch[.!]?$/i);
    if (stopwatch) {
        return [{ op: 'open', app: 'clock' }, ...stopwatch.slice(1).filter(Boolean).map((action) => ({
            op: 'control', action: action.toLowerCase(),
        }))];
    }
    const notepad = text.match(/^open (?:a blank )?notepad(?: tab)? and (?:write|type) ("(?:[^"\\]|\\.)*")(?:,? then append ("(?:[^"\\]|\\.)*"))?(?:,? then replace ("(?:[^"\\]|\\.)*") with ("(?:[^"\\]|\\.)*"))?[.!]?$/i);
    if (notepad) {
        const [, initial, additional, from, replacement] = notepad;
        const steps = [{ op: 'open', app: 'notepad' }, { op: 'set', text: JSON.parse(initial) }];
        if (additional) steps.push({ op: 'append', text: JSON.parse(additional) });
        if (from) steps.push({ op: 'replace', from: JSON.parse(from), text: JSON.parse(replacement) });
        return steps;
    }
    return null;
}

function compile(steps) {
    if (!Array.isArray(steps) || !steps.length || steps.length > 16) throw new Error('No supported workflow. See the README for apps and actions.');
    const opened = new Set();
    const commands = [];
    let app;
    let value;
    const literal = (text) => typeof text === 'string' && text.length <= 2048 && !/[\r\u0000]/.test(text);
    const digits = (number) => [...String(number)].map((digit) => `num${digit}Button`);
    for (const step of steps) {
        if (!step || typeof step !== 'object') throw new Error('Invalid workflow.');
        if (step.op === 'open' && (['calculator', 'notepad'].includes(step.app) || Object.hasOwn(adapters, step.app)) && !opened.has(step.app)) {
            app = step.app;
            opened.add(app);
            value = '';
            commands.push({ op: 'open', app });
        } else if (app === 'calculator' && step.op === 'calculate') {
            const { left, right, operator } = step;
            if (![left, right].every((n) => Number.isInteger(n) && n >= 0 && n <= 999999)
                || !Object.hasOwn(operators, operator)) throw new Error('Unsupported arithmetic.');
            value = String(operator === '+' ? left + right : operator === '-' ? left - right : left * right);
            const target = 'CalculatorResults';
            commands.push(
                { op: 'buttons', buttons: ['clearButton'], target, expect: '0', stage: 'clear' },
                { op: 'buttons', buttons: digits(left), target, expect: String(left), stage: 'first operand' },
                { op: 'buttons', buttons: [operators[operator], ...digits(right)], target, expect: String(right), stage: 'second operand' },
                { op: 'buttons', buttons: ['equalButton'], target, expect: value, stage: 'equals' },
            );
        } else if (app === 'notepad' && ['set', 'append', 'replace'].includes(step.op) && literal(step.text)) {
            const before = value;
            if (step.op === 'replace') {
                if (!literal(step.from) || !step.from || !value.includes(step.from)) throw new Error('Replacement text was not established by the workflow.');
                value = value.replace(step.from, () => step.text);
            } else {
                value = step.op === 'set' ? step.text : value + step.text;
            }
            if (!literal(value)) throw new Error('Editor text exceeds the supported size.');
            commands.push({ op: step.op, target: 'editor', before, expect: value });
        } else if (Object.hasOwn(adapters, app) && step.op === 'control' && Object.hasOwn(adapters[app].actions, step.action)) {
            commands.push({ op: 'control', action: step.action, stage: step.action });
        } else if (['notepad', 'calculator'].includes(app) && step.op === 'assert' && literal(step.text) && step.text === value) {
            commands.push({ op: 'assert', target: app === 'notepad' ? 'editor' : 'CalculatorResults', expect: value });
        } else {
            throw new Error('The workflow contains an unsupported or inconsistent step.');
        }
    }
    return commands;
}

function desktopWorker() {
    const executable = join(process.env.WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-STA', '-File', join(directory, 'desktop.ps1')], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const pending = new Map();
    let nextId = 0;
    let queue = Promise.resolve();
    let ready = false;
    let failure;
    const stopped = () => {
        failure = new Error('The Windows desktop worker exited.');
        if (!ready) settleReady.reject(failure);
        for (const request of pending.values()) request.reject(failure);
        pending.clear();
    };
    const settleReady = {};
    const readiness = new Promise((resolve, reject) => Object.assign(settleReady, { resolve, reject }));
    const start = performance.now();
    createInterface({ input: child.stdout }).on('line', (line) => {
        let reply;
        try { reply = JSON.parse(line); } catch { return; }
        if (reply.ready && !reply.id) {
            ready = true;
            settleReady.resolve();
            emit({ event: 'ready', ms: elapsed(start) });
        }
        const request = pending.get(reply.id);
        if (request) {
            pending.delete(reply.id);
            if (reply.error) request.reject(new Error(reply.error));
            else request.resolve(reply);
        }
    });
    child.on('error', stopped);
    child.on('close', stopped);
    child.stdin.on('error', stopped);
    readiness.catch(() => {});
    return {
        run(payload, signal) {
            const result = queue.then(async () => {
                await readiness;
                signal.throwIfAborted();
                if (failure) throw failure;
                const id = ++nextId;
                return new Promise((resolve, reject) => {
                    pending.set(id, { resolve, reject });
                    child.stdin.write(JSON.stringify({ ...payload, id }) + '\n', 'utf8');
                });
            });
            queue = result.catch(() => {});
            return result;
        },
        close() { child.kill(); },
    };
}

export function serve({ desktop = desktopWorker(), plan = planWithTopBilling, publish = emit } = {}) {
    let active;
    function stop() {
        if (!active) return;
        const { controller, id, started, context, text } = active;
        active = undefined;
        controller.abort();
        publish({ id, event: 'interrupted', ms: elapsed(started) });
        return [...(context ?? []), text].slice(-3);
    }
    function submit({ id, text, followUp, targetHandle }) {
        const started = performance.now();
        const context = stop() ?? followUp;
        const controller = new AbortController();
        const { signal } = controller;
        active = { controller, id, started, context, text };
        publish({ id, event: 'working', ms: elapsed(started) });
        const progress = (event, fields = {}) => {
            signal.throwIfAborted();
            publish({ id, event, ...fields, ms: elapsed(started) });
        };
        return (async () => {
            if (/^(?:inspect (?:this|the active) window|what(?:'s| is) in this window)[?.!]?$/i.test(text)) {
                if (!Number.isSafeInteger(targetHandle) || targetHandle === 0) throw new Error('Focus the window you want to inspect first.');
                const reply = await desktop.run({ handle: targetHandle, step: { op: 'inspect' } }, signal);
                progress('completed', { value: reply.value, bounds: reply.bounds, app: 'inspection' });
                return;
            }
            let steps = localPlan(text);
            const planningStart = performance.now();
            if (steps) progress('planned', { route: 'local', planningMs: elapsed(planningStart) });
            else {
                const response = await plan(text, context, signal);
                steps = response.steps;
                progress('planned', { route: 'Top Billing', model: response.model, headersMs: response.headersMs, planningMs: elapsed(planningStart) });
            }
            const commands = compile(steps);
            let handle;
            let visible;
            let bounds;
            let app;
            for (const step of commands) {
                const stepStart = performance.now();
                progress('step', { step: step.stage ?? step.op, app: step.app });
                if (step.op === 'buttons') {
                    for (const button of step.buttons) {
                        await desktop.run({ handle, app, step: { op: 'invoke', button } }, signal);
                    }
                }
                const applied = elapsed(stepStart);
                const reply = await desktop.run({ handle, app, step: step.op === 'buttons' ? { ...step, op: 'assert' } : step }, signal);
                handle = reply.handle ?? handle;
                bounds = reply.bounds ?? bounds;
                app = step.app ?? app;
                if (step.op === 'open') visible = undefined;
                visible = reply.value ?? visible;
                progress('verified', {
                    step: step.stage ?? step.op, app: step.app, launches: reply.launches, value: reply.value,
                    stepMs: elapsed(stepStart), actionMs: step.op === 'buttons' ? applied : reply.applyMs,
                    verifyMs: reply.verifyMs,
                });
            }
            progress('completed', { value: visible, bounds, app });
        })().catch((error) => {
            if (!signal.aborted) publish({ id, event: 'failed', message: error.message, ms: elapsed(started) });
        }).finally(() => {
            if (active?.controller === controller) active = undefined;
        });
    }
    return { submit, stop, close() { stop(); desktop.close(); } };
}

export function localSpeech({ small = false } = {}) {
    let worker;
    let ready;
    let closed = false;
    const startup = new AbortController();
    async function start() {
        const clock = performance.now();
        const voice = join(process.env.LOCALAPPDATA, 'DeskDive', 'voice');
        const listener = createServer();
        const port = await new Promise((resolve, reject) => {
            listener.once('error', reject);
            listener.listen(0, '127.0.0.1', () => {
                const { port } = listener.address();
                listener.close((error) => error ? reject(error) : resolve(port));
            });
        });
        if (closed) throw new Error('Voice was stopped.');
        const model = process.env.PETALDESK_WHISPER_MODEL
            ?? join(voice, small ? 'ggml-small.en-q5_1.bin' : 'ggml-base.en.bin');
        const executable = process.env.PETALDESK_WHISPER_EXE ?? join(voice, 'b5907', 'Release', 'whisper-server.exe');
        worker = spawn(executable, [
            '--model', model, '--host', '127.0.0.1', '--port', String(port),
            '--inference-path', '/v1/audio/transcriptions', '--no-gpu', '--threads', '6',
        ], { windowsHide: true, stdio: 'ignore' });
        let exited = false;
        worker.once('error', () => { exited = true; });
        worker.once('exit', () => { exited = true; });
        const origin = `http://127.0.0.1:${port}`;
        while (!exited && elapsed(clock) < 15000) {
            const health = await fetch(origin + '/health', { signal: AbortSignal.timeout(300) }).catch(() => null);
            if (health?.ok && !exited && !closed) return { origin, model: model.split(/[\\/]/).at(-1), startupMs: elapsed(clock) };
            if (closed) break;
            await delay(40, undefined, { signal: startup.signal });
        }
        worker.kill();
        throw new Error('The existing local Whisper server did not become ready.');
    }
    return {
        warm() {
            ready ??= start();
            return ready;
        },
        async transcribe(wav, signal) {
            const { origin } = await this.warm();
            signal.throwIfAborted();
            const start = performance.now();
            const body = new FormData();
            body.append('file', new Blob([wav], { type: 'audio/wav' }), 'request.wav');
            body.append('response_format', 'json');
            const response = await fetch(origin + '/v1/audio/transcriptions', {
                method: 'POST', body, signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
            });
            if (!response.ok) throw new Error('Local transcription failed.');
            const data = await response.json();
            const text = data.text?.trim();
            if (!text) throw new Error('No speech was recognized.');
            return { text, transcriptionMs: elapsed(start) };
        },
        close() { closed = true; startup.abort(); worker?.kill(); },
    };
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase()) {
    const service = process.argv.includes('--local-only') ? serve({
        plan: async () => { throw new Error('Local-only mode. Use a supported offline command from the README.'); },
    }) : serve();
    const voice = process.argv.includes('--voice') ? localSpeech({ small: process.argv.includes('--small-voice') }) : null;
    let recording;
    let voiceContext;
    voice?.warm().then((metadata) => emit({ event: 'voice ready', model: metadata.model, ms: metadata.startupMs }))
        .catch(() => emit({ event: 'voice unavailable' }));
    const input = createInterface({ input: process.stdin });
    input.on('line', async (line) => {
        try {
            const command = JSON.parse(line);
            if (command.op === 'stop') {
                recording?.abort();
                voiceContext = undefined;
                service.stop();
            } else if (command.op === 'voice-start' && voice) {
                recording?.abort();
                voiceContext = service.stop();
            } else if (command.op === 'audio' && voice && typeof command.wav === 'string' && command.wav.length <= 1400000) {
                recording?.abort();
                const followUp = service.stop() ?? voiceContext;
                voiceContext = undefined;
                const controller = new AbortController();
                recording = controller;
                emit({ id: command.id, event: 'transcribing' });
                try {
                    const result = await voice.transcribe(Buffer.from(command.wav, 'base64'), controller.signal);
                    controller.signal.throwIfAborted();
                    emit({ id: command.id, event: 'transcript', ...result });
                    if (/^(?:(?:please )?stop(?: working)?|cancel)[.!]?$/i.test(result.text)) service.stop();
                    else await service.submit({ id: command.id, text: result.text, followUp, targetHandle: command.targetHandle });
                } catch (error) {
                    if (!controller.signal.aborted) emit({ id: command.id, event: 'failed', message: error.message });
                } finally {
                    if (recording === controller) recording = undefined;
                }
            }
            else if (typeof command.text === 'string' && command.text.trim() && command.text.length <= 4096) {
                recording?.abort();
                service.submit({ id: command.id, text: command.text.trim(), targetHandle: command.targetHandle });
            }
        } catch { emit({ event: 'failed', message: 'Invalid request.' }); }
    });
    input.on('close', () => { recording?.abort(); voice?.close(); service.close(); });
}

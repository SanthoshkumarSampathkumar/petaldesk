import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { localSpeech, serve } from './assistant.mjs';

const voiceFixtures = [
    'Open Calculator and do fifty plus sixty.',
    'Open Calculator and do twelve times four.',
    'Stop.',
];

function synthesize(phrase) {
    const script = `
        $ErrorActionPreference = 'Stop'
        $ProgressPreference = 'SilentlyContinue'
        Add-Type -AssemblyName System.Speech
        $s = [System.Speech.Synthesis.SpeechSynthesizer]::new()
        $wav = Join-Path $env:TEMP ('PetalDesk-fixture-' + [guid]::NewGuid() + '.wav')
        $f = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,16,1)
        try {
            $s.SetOutputToWaveFile($wav,$f)
            $s.Speak('${phrase}')
            $s.SetOutputToNull()
            [Convert]::ToBase64String([IO.File]::ReadAllBytes($wav))
        } finally {
            $s.Dispose()
            Remove-Item -LiteralPath $wav -ErrorAction SilentlyContinue
        }
    `;
    const base64 = execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], { encoding: 'utf8', windowsHide: true, maxBuffer: 2000000 });
    return Buffer.from(base64.trim(), 'base64');
}

function approximatePrefix(wav) {
    const data = wav.indexOf('data', 12);
    assert(data >= 12);
    const size = Math.min(32000, wav.readUInt32LE(data + 4));
    const prefix = Buffer.from(wav.subarray(0, data + 8 + size));
    prefix.writeUInt32LE(prefix.length - 8, 4);
    prefix.writeUInt32LE(size, data + 4);
    return prefix;
}

const send = (child, payload) => child.stdin.write(JSON.stringify(payload) + '\n');

async function checkDesktop({ voice = false } = {}) {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./assistant.mjs', import.meta.url)),
        ...(voice ? ['--voice'] : [])]);
    const lines = createInterface({ input: child.stdout });
    const seen = [];
    let released;
    let stopSent;
    let superseded;
    const fixture = voice ? synthesize(voiceFixtures[0]) : null;
    const stopFixture = voice ? synthesize(voiceFixtures[2]) : null;
    try {
        for await (const line of lines) {
            const event = JSON.parse(line);
            seen.push(event);
            if (event.event === 'failed' || event.event === 'voice unavailable') {
                throw new Error(event.message ?? event.event);
            }
            console.log(line);
            if (!voice && event.event === 'ready') {
                send(child, { id: 1, text: 'Open Calculator and do 50 + 60' });
            }
            if (voice && event.event === 'voice ready') {
                released = performance.now();
                send(child, { op: 'audio', id: 1, wav: fixture.toString('base64') });
            }
            if (voice && event.id === 1 && event.event === 'step' && event.step === 'clear') {
                console.log(JSON.stringify({ measured: 'synthetic release to first input', ms: performance.now() - released }));
            }
            if (event.id === 1 && event.event === 'completed') {
                assert.equal(event.value, '110');
                if (voice) {
                    console.log(JSON.stringify({ measured: 'synthetic release to verified value', ms: performance.now() - released }));
                    send(child, { id: 6, text: 'Open a new Notepad tab and type "interruption test".' });
                    continue;
                }
                send(child, { id: 2, text: 'Open a new blank Notepad. Set the text to "PetalDesk test". Append " blue". Then replace "blue" with "green". Verify the editor says "PetalDesk test green".' });
            }
            if (event.id === 2 && event.event === 'completed') {
                assert.equal(event.value, 'PetalDesk test green');
                send(child, { id: 3, text: 'In Notepad, create a blank tab and write exactly "red tulip".' });
            }
            if (event.id === 3 && event.event === 'working') {
                setTimeout(() => {
                    superseded = performance.now();
                    send(child, { id: 4, text: 'Change the text to "blue tulip".' });
                }, 150);
            }
            if (event.id === 3 && event.event === 'interrupted') {
                console.log(JSON.stringify({ measured: 'follow-up acknowledgement', ms: performance.now() - superseded }));
            }
            if (event.id === 4 && event.event === 'completed') {
                assert.equal(event.value, 'blue tulip');
                assert(!seen.some((item) => item.id === 3 && item.event === 'verified'));
                send(child, { id: 5, text: 'In Notepad, create a blank tab and write exactly "cancelled sample".' });
            }
            if (event.id === 5 && event.event === 'working') {
                setTimeout(() => {
                    stopSent = performance.now();
                    send(child, { op: 'stop' });
                }, 150);
            }
            if (event.id === 5 && event.event === 'interrupted') {
                console.log(JSON.stringify({ measured: 'Stop acknowledgement', ms: performance.now() - stopSent }));
                assert(!seen.some((item) => item.id === 5 && item.event === 'verified'));
                send(child, { id: 8, text: 'Open Calculator and calculate 8 + 9. Then open a blank Notepad tab and write exactly "Result: 17".' });
            }
            if (event.id === 8 && event.event === 'completed') {
                assert.equal(event.value, 'Result: 17');
                assert(seen.some((item) => item.id === 8 && item.step === 'equals' && item.value === '17'));
                break;
            }
            if (event.id === 6 && event.event === 'working') {
                setTimeout(() => {
                    stopSent = performance.now();
                    send(child, { op: 'voice-start' });
                    send(child, { op: 'audio', id: 7, wav: stopFixture.toString('base64') });
                }, 150);
            }
            if (event.id === 6 && event.event === 'interrupted') {
                console.log(JSON.stringify({ measured: 'voice barge-in acknowledgement', ms: performance.now() - stopSent }));
            }
            if (event.id === 7 && event.event === 'transcript') {
                assert.match(event.text, /^stop[.!]?$/i);
                assert(seen.some((item) => item.id === 6 && item.event === 'interrupted'));
                assert(!seen.some((item) => item.id === 6 && item.event === 'verified'));
                break;
            }
        }
        assert(seen.some((item) => item.id === (voice ? 7 : 8) && item.event === (voice ? 'transcript' : 'completed')));
    } finally {
        child.stdin.end();
        lines.close();
    }
}

async function checkSpeech() {
    for (const small of [true, false]) {
        const speech = localSpeech({ small });
        try {
            console.log(await speech.warm());
            for (const phrase of voiceFixtures) {
                const wav = synthesize(phrase);
                const signal = AbortSignal.timeout(20000);
                const final = await speech.transcribe(wav, signal);
                const sample = { phrase, final };
                if (phrase !== 'Stop.') {
                    sample.oneSecondPrefix = await speech.transcribe(approximatePrefix(wav), signal)
                        .catch((error) => ({ failure: error.message }));
                }
                console.log(JSON.stringify(sample));
            }
        } finally { speech.close(); }
    }
}

async function checkCancellationBarrier() {
    const events = [];
    const calls = [];
    let service;
    let unblock;
    let inFlight;
    const reached = new Promise((resolve) => { inFlight = resolve; });
    const desktop = {
        async run({ step }, signal) {
            signal.throwIfAborted();
            calls.push(step.op);
            if (step.op === 'open') return { handle: 1, launches: 1 };
            if (step.op === 'set') {
                await new Promise((resolve) => { unblock = resolve; inFlight(); });
                return { value: step.expect };
            }
            throw new Error('An interrupted step ran.');
        },
    };
    service = serve({
        desktop,
        plan: async () => ({ steps: [
            { op: 'open', app: 'notepad' },
            { op: 'set', text: 'tulip' },
            { op: 'append', text: ' fern' },
        ] }),
        publish: (event) => events.push(event),
    });
    const job = service.submit({ id: 1, text: 'Start test fixture' });
    await reached;
    service.stop();
    unblock();
    await job;
    assert.deepEqual(calls, ['open', 'set']);
    assert.deepEqual(events.filter((x) => x.event === 'verified').map((x) => x.step), ['open']);
    assert.equal(events.at(-1).event, 'interrupted');
    console.log('Cancellation barrier passed with an in-flight desktop action.');
}

async function checkOfflineRoutes() {
    const events = [];
    const commands = [];
    const service = serve({
        desktop: {
            async run({ step, handle }) {
                commands.push(step);
                return {
                    handle: handle ?? 11,
                    value: step.expect ?? ({ start: 'Stopwatch running', pause: 'Stopwatch paused' })[step.action]
                        ?? (step.op === 'inspect' ? 'Test window: Continue' : undefined),
                };
            },
        },
        plan: async () => { throw new Error('Offline commands must not contact a planner.'); },
        publish: (event) => events.push(event),
    });
    await service.submit({ id: 1, text: 'Open Calculator and do 50 + 60' });
    await service.submit({ id: 2, text: 'Open Notepad and write "blue tulip", then append " and fern", then replace "blue" with "green".' });
    await service.submit({ id: 3, text: 'Open Clock and start, then pause the stopwatch.' });
    await service.submit({ id: 4, text: 'Inspect this window', targetHandle: 42 });
    const values = events.filter((event) => event.event === 'completed').map((event) => event.value);
    assert.deepEqual(values, ['110', 'green tulip and fern', 'Stopwatch paused', 'Test window: Continue']);
    assert.deepEqual(commands.filter((step) => step.op === 'control').map((step) => step.action), ['start', 'pause']);
    console.log('Offline Calculator, Notepad, Stopwatch and inspection routes passed.');
}

async function checkOfflineDesktop() {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./assistant.mjs', import.meta.url)), '--local-only']);
    const requests = [
        ['Open Calculator and do 50 + 60', '110'],
        ['Open Notepad and write "blue tulip", then append " and fern", then replace "blue" with "green".', 'green tulip and fern'],
        ['Open Clock and start, then pause the stopwatch.', 'Stopwatch paused'],
    ];
    const lines = createInterface({ input: child.stdout });
    let position = 0;
    const timer = setTimeout(() => child.kill(), 30000);
    try {
        for await (const line of lines) {
            const event = JSON.parse(line);
            console.log(line);
            if (event.event === 'failed') throw new Error(event.message);
            if (event.event === 'completed') {
                assert.equal(event.value, requests[position++][1]);
                if (position === requests.length) break;
            }
            if (event.event === 'ready' || event.event === 'completed') {
                send(child, { id: position + 1, text: requests[position][0] });
            }
        }
        assert.equal(position, requests.length);
    } finally {
        clearTimeout(timer);
        child.stdin.end();
        lines.close();
    }
}

await checkCancellationBarrier();
await checkOfflineRoutes();
if (process.argv.includes('--speech')) await checkSpeech();
else if (process.argv.includes('--voice-action')) await checkDesktop({ voice: true });
else if (process.argv.includes('--offline-desktop')) await checkOfflineDesktop();
else if (process.argv.includes('--desktop')) await checkDesktop();

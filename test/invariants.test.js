import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIPPED_DIRECTORIES = new Set(['test', 'docs', 'node_modules', '.git', '.claude']);

function sourceFiles(dir) {
    const files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!SKIPPED_DIRECTORIES.has(entry.name)) files.push(...sourceFiles(full));
        } else if (/\.(js|css|html)$/.test(entry.name)) {
            files.push(full);
        }
    }
    return files;
}

// Each relaxation the design allows (§15) is confined to one named module: `allowedIn`.
const FORBIDDEN = [
    { pattern: /data-maid\/delete/, why: 'the extension never deletes backups' },
    { pattern: /chats\/delete/, why: 'chats are deleted only through core\'s own delete functions' },
    {
        pattern: /chats\/save/,
        why: 'restores go through import; only the closed-chat writer saves, unforced with the existing integrity',
        allowedIn: ['lib/chatFileWriter.js'],
    },
    { pattern: /\binnerHTML\b|\bouterHTML\b|insertAdjacentHTML/, why: 'backup content is only ever inserted as text' },
    { pattern: /position:\s*fixed/, why: 'the native Popup is the only overlay' },
    { pattern: /third-party\//, why: 'no hardcoded extension location' },
    {
        pattern: /\bchat\.(push|splice|pop|shift|unshift)\s*\(|\bchat\.length\s*=(?!=)|saveChat|updateChatMetadata/,
        why: 'the live chat is never written',
    },
    {
        pattern: /chatMetadata|chat_metadata\s*\[|saveMetadata/,
        why: 'only the chat-links module touches the open chat\'s metadata (world_info and the snapshot key)',
        allowedIn: ['lib/chatLinks.js'],
    },
    { pattern: /\.\s*variables\b|\[\s*['"]variables['"]\s*\]/, why: 'chat headers carry chat variables (including the decoded master prompt); they are never read' },
    { pattern: /createObjectURL/, why: 'backups are never offered as a download' },
    { pattern: /console\.log\(/, why: 'nothing is logged except warnings and errors, and never chat text' },
];

test('source files keep the safety invariants', () => {
    const files = sourceFiles(root);
    assert.ok(files.length > 0, 'no source files found');
    for (const file of files) {
        const relative = path.relative(root, file).split(path.sep).join('/');
        const text = fs.readFileSync(file, 'utf8');
        for (const { pattern, why, allowedIn } of FORBIDDEN) {
            if (allowedIn?.includes(relative)) continue;
            assert.doesNotMatch(text, pattern, `${relative}: ${why}`);
        }
    }
});

test('every allowance names a module that exists', () => {
    for (const { allowedIn = [] } of FORBIDDEN) {
        for (const file of allowedIn) assert.ok(fs.existsSync(path.join(root, file)), `${file} is allowed but missing`);
    }
});

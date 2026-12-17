// Which kind an item is, from its file name and the first bytes of the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindOf } from '../items/kinds.js';

const head = (text) => Buffer.from(text, 'utf8');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF = Buffer.from('GIF89a......');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const PDF = Buffer.from('%PDF-1.7\n');

test('text', () => {
  assert.equal(kindOf('notes.txt', head('hello')), 'text');
  assert.equal(kindOf('README', head('hello')), 'text');
  assert.equal(kindOf('app.log', head('2026-12-17 started')), 'text');
});

test('markdown', () => {
  assert.equal(kindOf('plan.md', head('# Plan')), 'markdown');
  assert.equal(kindOf('PLAN.MARKDOWN', head('# Plan')), 'markdown');
});

test('code', () => {
  for (const name of ['a.js', 'a.mjs', 'a.ts', 'a.py', 'a.rs', 'a.go', 'a.java', 'a.c', 'a.cpp', 'a.h', 'a.cs', 'a.rb', 'a.sh', 'a.json',
    'a.yaml', 'a.yml', 'a.toml', 'a.html', 'a.css', 'a.xml', 'a.sql', 'a.svg', 'Dockerfile', 'Makefile']) {
    assert.equal(kindOf(name, head('x')), 'code', name);
  }
});

test('image, by the first bytes, whatever the name says', () => {
  assert.equal(kindOf('shot.png', PNG), 'image');
  assert.equal(kindOf('photo.jpg', JPEG), 'image');
  assert.equal(kindOf('photo.jpeg', JPEG), 'image');
  assert.equal(kindOf('anim.gif', GIF), 'image');
  assert.equal(kindOf('pic.webp', WEBP), 'image');
  assert.equal(kindOf('noext', PNG), 'image');
  assert.equal(kindOf('wrong.txt', PNG), 'image');
});

test('a picture name with something else inside is a plain file, never a broken picture', () => {
  assert.equal(kindOf('shot.png', head('this is not a picture')), 'file');
  assert.equal(kindOf('shot.png', Buffer.from([0, 1, 2, 3])), 'file');
});

test('table', () => {
  assert.equal(kindOf('data.csv', head('a,b\n1,2')), 'table');
  assert.equal(kindOf('data.tsv', head('a\tb')), 'table');
});

test('diff, by extension or by what the file starts with', () => {
  assert.equal(kindOf('change.diff', head('--- a\n+++ b')), 'diff');
  assert.equal(kindOf('change.patch', head('x')), 'diff');
  assert.equal(kindOf('change.txt', head('diff --git a/x b/x\nindex 1..2')), 'diff');
  assert.equal(kindOf('change', head('--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@')), 'diff');
  assert.equal(kindOf('note.txt', head('a line of dashes\n--- not a diff')), 'text');
});

test('pdf, by the first bytes or the name', () => {
  assert.equal(kindOf('paper.pdf', PDF), 'pdf');
  assert.equal(kindOf('paper', PDF), 'pdf');
  assert.equal(kindOf('paper.pdf', head('not really')), 'file');
});

test('file: anything the room cannot show', () => {
  assert.equal(kindOf('setup.exe', Buffer.from([0x4d, 0x5a, 0, 0, 3, 0])), 'file');
  assert.equal(kindOf('archive.zip', Buffer.from([0x50, 0x4b, 3, 4, 0, 0])), 'file');
  assert.equal(kindOf('song.mp3', Buffer.from([0x49, 0x44, 0x33, 3, 0, 0])), 'file');
  assert.equal(kindOf('mystery.bin', Buffer.from([0, 0, 0, 0])), 'file');
});

test('an unknown extension that holds plain text is text; no first bytes at all falls back to the name', () => {
  assert.equal(kindOf('thing.xyz', head('just words')), 'text');
  assert.equal(kindOf('plan.md'), 'markdown');
  assert.equal(kindOf('a.py', new Uint8Array(0)), 'code');
  assert.equal(kindOf('thing.xyz'), 'file');
  assert.equal(kindOf('', head('x')), 'text');
  assert.equal(kindOf(undefined, undefined), 'file');
});

test('a folder path in the name does not matter, and a dot-name is read by its whole name', () => {
  assert.equal(kindOf('C:\\work\\src\\a.py', head('x')), 'code');
  assert.equal(kindOf('/home/x/plan.md', head('x')), 'markdown');
  assert.equal(kindOf('.gitignore', head('node_modules')), 'text');
});

test('a text with a byte-order mark and accents is still text', () => {
  assert.equal(kindOf('zoe.txt', Buffer.from('\ufeffZoë café naïve Ω', 'utf8')), 'text');
});

test('a known text name keeps its kind when the head is not valid UTF-8; an unknown name with such bytes is a file', () => {
  const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2c, 0x31, 0x0a]); // "café,1" in Windows-1252
  assert.equal(kindOf('menu.csv', latin1), 'table');
  assert.equal(kindOf('notes.txt', latin1), 'text');
  assert.equal(kindOf('readme.md', latin1), 'markdown');
  assert.equal(kindOf('tool.py', latin1), 'code');
  assert.equal(kindOf('utf16.txt', Buffer.from([0xff, 0xfe, 0x61, 0, 0x62, 0])), 'text');
  assert.equal(kindOf('blob.dat', latin1), 'file');
});

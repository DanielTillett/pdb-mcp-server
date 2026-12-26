import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'test', version: '1' });
before(async () => {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--import', './fixtures/api.js', 'build/index.js'],
  }));
  const { tools } = await client.listTools();
  assert.deepEqual((await client.listResources()).resources, []);
  assert.ok(tools.some(tool => tool.name === 'search_structures'));
});
after(() => client.close());

async function call(method, args) {
  const result = await client.callTool({ name: method, arguments: args });
  const text = result.content[0].text;
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

test('uses reported quality fields without fabricating absent metrics', async () => {
  const quality = await call('get_structure_quality', { pdb_id: '1ABC' });
  assert.deepEqual(quality, { pdb_id: '1abc', resolution: 1.5, r_work: 0.18, r_free: null });
  await assert.rejects(call('get_structure_info', { pdb_id: '2ABC' }), /Invalid RCSB/);
});

test('accepts empty searches but rejects invalid filters', async () => {
  const page = await call('search_structures', { query: 'example' });
  assert.deepEqual(page.result_set, []);
  await assert.rejects(call('search_structures', { query: 'test', resolution_range: '3-2' }), /range/);
  await assert.rejects(call('search_by_uniprot', { uniprot_id: 'example', limit: 1.5 }), /limit/);
});

test('rejects HTML downloads from both tools and resource reads', async () => {
  for (const tool of ['get_structure_info', 'download_structure']) {
    await assert.rejects(call(tool, { pdb_id: '1abc', format: 'pdb' }), /Invalid PDB file/);
  }
  await assert.rejects(client.readResource({ uri: 'pdb://coordinates/1abc' }), /Invalid PDB file/);
});

test('expands the NMR shorthand into exact methods', async () => {
  const page = await call('search_structures', { query: 'example', experimental_method: 'NMR' });
  assert.equal(page.filter.logical_operator, 'or');
  assert.deepEqual(page.filter.nodes.map(node => node.parameters.value), ['SOLUTION NMR', 'SOLID-STATE NMR']);
});

test('rejects an invalid provider record', async () => {
  await assert.rejects(call('download_structure', { pdb_id: '3ABC', format: 'pdb' }), /Unexpected structure file format/i);
});

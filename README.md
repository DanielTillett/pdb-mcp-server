# Protein Data Bank MCP server

Search experimental structure records and retrieve entries and quality information.

A missing quality field can be `null`. Check the experimental method before comparing measurements.

## Connect a client

Use Node.js 26 or later. Run these commands in the repository directory.

```sh
npm ci
npm test
```

Replace `/absolute/path/to` with the directory that contains your checkout. Add this entry to your client’s Model Context Protocol (MCP) configuration. The client starts the server over standard input and output.

```json
{
  "mcpServers": {
    "pdb": {
      "command": "node",
      "args": [
        "/absolute/path/to/pdb-mcp-server/build/index.js"
      ]
    }
  }
}
```

## Try a request

Select `get_structure_quality` in your MCP client. Pass this JSON as the tool arguments.

```json
{
  "pdb_id": "4HHB"
}
```

## Use with BioClaw

Set `PDB_MCP_SERVER_PATH` in BioClaw’s `.env` to the absolute path of this checkout. Run `npm run test:proteins` from BioClaw to check the [whole suite](https://github.com/DanielTillett/bioclaw/blob/main/docs/servers.md). Prepare the other servers in the suite first.

## Operation reference

The server exposes 5 tools and 5 operations.

These tools take arguments directly. Use `tools/list` for the full schema. A dash means that the schema has no required fields.

| Tool | Required fields |
| --- | --- |
| `search_structures` | `query` |
| `get_structure_info` | `pdb_id` |
| `download_structure` | `pdb_id` |
| `search_by_uniprot` | `uniprot_id` |
| `get_structure_quality` | `pdb_id` |

## Read a resource

If your client supports MCP resources, call `resources/templates/list` to see the available templates. Replace the fields in braces with your values and use `resources/read` to retrieve a record.

- `pdb://structure/{pdb_id}`
- `pdb://coordinates/{pdb_id}`

## API integration

This server integrates with:

- **RCSB PDB REST API** (https://data.rcsb.org/): For structure metadata and information
- **RCSB PDB Search API** (https://search.rcsb.org/): For advanced search capabilities
- **RCSB PDB File Download** (https://files.rcsb.org/): For structure file downloads

## Structure data and quality

The supported formats are PDB, mmCIF and XML. Assembly downloads accept PDB or mmCIF. Quality results include the first reported resolution, R-work and R-free values when available. Missing values are null. The server does not assign an overall rating.

## Error handling

The server includes robust error handling for:

- Invalid PDB IDs
- Network connectivity issues
- API rate limiting
- Missing structure files
- Malformed requests

## Attribution

This project is developed by **Augmented Nature**
🌐 Website: [augmentednature.ai](https://augmentednature.ai)

## Citation
If you use this project in your research or publications, please cite it as follows:

```bibtex
@misc{pdbmcp2025,
author = {Moudather Chelbi},
title = {Protein Data Bank (PDB) MCP Server},
year = {2025},
howpublished = {https://github.com/Augmented-Nature/PDB-MCP-Server},
note = {Accessed: 2025-06-29}
}
```

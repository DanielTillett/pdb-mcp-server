#!/usr/bin/env node
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  type Tool,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import axios, { AxiosInstance } from 'axios';

// Type guards and validation functions
const isValidPDBIdArgs = (
  args: any
): args is { pdb_id: string; format?: 'json' | 'pdb' | 'mmcif' | 'xml' } => {
  return (
    typeof args === 'object' &&
    args !== null &&
    typeof args.pdb_id === 'string' &&
    args.pdb_id.length === 4 &&
    /^[0-9][a-zA-Z0-9]{3}$/i.test(args.pdb_id) &&
    (args.format === undefined || ['json', 'pdb', 'mmcif', 'xml'].includes(args.format))
  );
};

const isValidDownloadArgs = (
  args: any
): args is { pdb_id: string; format?: 'pdb' | 'mmcif' | 'xml'; assembly_id?: string } => {
  return (
    typeof args === 'object' &&
    args !== null &&
    typeof args.pdb_id === 'string' &&
    args.pdb_id.length === 4 &&
    /^[0-9][a-zA-Z0-9]{3}$/i.test(args.pdb_id) &&
    (args.format === undefined || ['pdb', 'mmcif', 'xml'].includes(args.format)) &&
    (args.assembly_id === undefined || typeof args.assembly_id === 'string')
  );
};

const isValidSearchArgs = (
  args: any
): args is { query: string; limit?: number; sort_by?: string; experimental_method?: string; resolution_range?: string } => {
  return (
    typeof args === 'object' &&
    args !== null &&
    typeof args.query === 'string' &&
    args.query.length > 0 &&
    (args.limit === undefined || (typeof args.limit === 'number' && args.limit > 0 && args.limit <= 1000)) &&
    (args.sort_by === undefined || typeof args.sort_by === 'string') &&
    (args.experimental_method === undefined || typeof args.experimental_method === 'string') &&
    (args.resolution_range === undefined || typeof args.resolution_range === 'string')
  );
};

async function download(url: string) {
  const response = await axios.get(url, { timeout: 30000, responseType: 'text' });
  const data = response.data;
  if (typeof data !== 'string' || !data.trim() || /^\s*(?:<!doctype\s+html|<html\b)/i.test(data)) {
    throw new Error('Invalid PDB file response');
  }
  return response;
}

class PDBServer {
  private server: Server;
  private apiClient: AxiosInstance;
  private rcsb_apiClient: AxiosInstance;

  constructor() {
    this.server = new Server(
      {
        name: 'pdb-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          resources: {},
          tools: {},
        },
      }
    );

    // Initialize PDB API clients
    this.apiClient = axios.create({
      baseURL: 'https://data.rcsb.org/rest/v1',
      timeout: 30000,
      headers: {
        'User-Agent': 'PDB-MCP-Server/1.0.0',
        'Accept': 'application/json',
      },
    });

    this.rcsb_apiClient = axios.create({
      baseURL: 'https://search.rcsb.org/rcsbsearch/v2',
      timeout: 30000,
      headers: {
        'User-Agent': 'PDB-MCP-Server/1.0.0',
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      },
    });

    this.apiClient.interceptors.response.use(response => {
      if (typeof response.data?.rcsb_id !== 'string' || response.config.url?.split('/').pop()?.toUpperCase() !== response.data.rcsb_id.toUpperCase()) throw new Error('Invalid RCSB entry');
      return response;
    });
    this.rcsb_apiClient.interceptors.response.use(response => {
      if (response.status === 204) response.data = { total_count: 0, result_set: [] };
      if (!Array.isArray(response.data?.result_set)) throw new Error('Invalid RCSB search response');
      return response;
    });

    this.setupResourceHandlers();
    this.setupToolHandlers();

    // Error handling
    this.server.onerror = (error: any) => console.error('[MCP Error]', error);
    process.on('SIGINT', async () => {
      await this.server.close();
      process.exit(0);
    });
  }

  private setupResourceHandlers() {
    this.server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [] }));
    // List available resource templates
    this.server.setRequestHandler(
      ListResourceTemplatesRequestSchema,
      async () => ({
        resourceTemplates: [
          {
            uriTemplate: 'pdb://structure/{pdb_id}',
            name: 'PDB structure entry',
            mimeType: 'application/json',
            description: 'Complete structure information for a PDB ID',
          },
          {
            uriTemplate: 'pdb://coordinates/{pdb_id}',
            name: 'PDB coordinates',
            mimeType: 'chemical/x-pdb',
            description: 'Structure coordinates in PDB format',
          },
        ],
      })
    );

    // Handle resource requests
    this.server.setRequestHandler(
      ReadResourceRequestSchema,
      async (request: any) => {
        const uri = request.params.uri;

        // Handle structure info requests
        const structureMatch = uri.match(/^pdb:\/\/structure\/([0-9][a-zA-Z0-9]{3})$/i);
        if (structureMatch) {
          const pdbId = structureMatch[1].toLowerCase();
          try {
            const response = await this.apiClient.get(`/core/entry/${pdbId}`);

            return {
              contents: [
                {
                  uri: request.params.uri,
                  mimeType: 'application/json',
                  text: JSON.stringify(response.data, null, 2),
                },
              ],
            };
          } catch (error) {
            throw new McpError(
              ErrorCode.InternalError,
              `Failed to fetch PDB structure ${pdbId}: ${error instanceof Error ? error.message : 'Unknown error'}`
            );
          }
        }

        // Handle coordinates requests
        const coordinatesMatch = uri.match(/^pdb:\/\/coordinates\/([0-9][a-zA-Z0-9]{3})$/i);
        if (coordinatesMatch) {
          const pdbId = coordinatesMatch[1].toLowerCase();
          try {
            const response = await download(`https://files.rcsb.org/download/${pdbId}.pdb`);

            return {
              contents: [
                {
                  uri: request.params.uri,
                  mimeType: 'chemical/x-pdb',
                  text: response.data,
                },
              ],
            };
          } catch (error) {
            throw new McpError(
              ErrorCode.InternalError,
              `Failed to fetch PDB coordinates for ${pdbId}: ${error instanceof Error ? error.message : 'Unknown error'}`
            );
          }
        }

        throw new McpError(
          ErrorCode.InvalidRequest,
          `Invalid URI format: ${uri}`
        );
      }
    );
  }

  private setupToolHandlers() {
    const catalog: { tools: Tool[] } = {
      tools: [
        {
          name: 'search_structures',
          description: 'Search PDB database for protein structures by keyword, protein name, or PDB ID',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              query: { type: 'string', pattern: '\\S', description: 'Search query (protein name, keyword, PDB ID, etc.)' },
              limit: { type: 'integer', description: 'Number of results to return (1-1000, default: 25)', minimum: 1, maximum: 1000 },
              sort_by: { type: 'string', pattern: '\\S', description: 'Sort results by (release_date, resolution, etc.)' },
              experimental_method: { type: 'string', pattern: '\\S', description: 'Filter by experimental method (X-RAY, NMR, ELECTRON MICROSCOPY)' },
              resolution_range: { type: 'string', pattern: '\\S', description: 'Resolution range filter (e.g., "1.0-2.0")' },
            },
            required: ['query'],
          },
        },
        {
          name: 'get_structure_info',
          description: 'Get detailed information for a specific PDB structure',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              pdb_id: { type: 'string', pattern: '\\S', description: 'PDB ID (4-character code, e.g., 1ABC)' },
              format: { type: 'string', enum: ['json', 'pdb', 'mmcif', 'xml'], description: 'Output format (default: json)' },
            },
            required: ['pdb_id'],
          },
        },
        {
          name: 'download_structure',
          description: 'Download structure coordinates in various formats',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              pdb_id: { type: 'string', pattern: '\\S', description: 'PDB ID (4-character code)' },
              format: { type: 'string', enum: ['pdb', 'mmcif', 'xml'], description: 'File format (default: pdb)' },
              assembly_id: { type: 'string', pattern: '^[1-9][0-9]*$', description: 'Biological assembly ID (optional)' },
            },
            required: ['pdb_id'],
          },
        },
        {
          name: 'search_by_uniprot',
          description: 'Find PDB structures associated with a UniProt accession',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              uniprot_id: { type: 'string', pattern: '\\S', description: 'UniProt accession number' },
              limit: { type: 'integer', description: 'Number of results to return (1-1000, default: 25)', minimum: 1, maximum: 1000 },
            },
            required: ['uniprot_id'],
          },
        },
        {
          name: 'get_structure_quality',
          description: 'Get structure quality metrics and validation data',
          inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              pdb_id: { type: 'string', pattern: '\\S', description: 'PDB ID (4-character code)' },
            },
            required: ['pdb_id'],
          },
        },
      ],
    };
    const ajv = new AjvJsonSchemaValidator();
    const validators = new Map(catalog.tools.map(tool => [tool.name, ajv.getValidator(tool.inputSchema)]));
    this.server.setRequestHandler(ListToolsRequestSchema, async () => catalog);

    this.server.setRequestHandler(CallToolRequestSchema, async (request: any) => {
      const { name, arguments: args } = request.params;
      const check = validators.get(name)?.(args ?? {});
      if (check && !check.valid) throw new McpError(ErrorCode.InvalidParams, check.errorMessage);

      switch (name) {
        case 'search_structures':
          return this.handleSearchStructures(args);
        case 'get_structure_info':
          return this.handleGetStructureInfo(args);
        case 'download_structure':
          return this.handleDownloadStructure(args);
        case 'search_by_uniprot':
          return this.handleSearchByUniprot(args);
        case 'get_structure_quality':
          return this.handleGetStructureQuality(args);
        default:
          throw new McpError(
            ErrorCode.MethodNotFound,
            `Unknown tool: ${name}`
          );
      }
    });
  }

  // Tool handlers
  private async handleSearchStructures(args: any) {
    if (!isValidSearchArgs(args)) {
      throw new McpError(ErrorCode.InvalidParams, 'Invalid search arguments');
    }

    try {
      const searchQuery: any = {
        query: {
          type: "terminal",
          service: "full_text",
          parameters: {
            value: args.query
          }
        },
        return_type: "entry",
        request_options: {
          paginate: {
            start: 0,
            rows: args.limit || 25
          },
          results_content_type: ["experimental"],
          sort: [
            {
              sort_by: args.sort_by === 'resolution' ? 'rcsb_entry_info.resolution_combined'
                : args.sort_by === 'release_date' ? 'rcsb_accession_info.initial_release_date' : args.sort_by || 'score',
              direction: args.sort_by === 'resolution' ? 'asc' : 'desc'
            }
          ]
        }
      };

      // Add filters if provided
      if (args.experimental_method || args.resolution_range) {
        const filters = [];

        if (args.experimental_method) {
          const method = args.experimental_method.trim().toUpperCase();
          const methods = method === 'NMR' ? ['SOLUTION NMR', 'SOLID-STATE NMR']
            : [method === 'X-RAY' ? 'X-RAY DIFFRACTION' : method];
          const nodes = methods.map(value => ({
            type: 'terminal',
            service: 'text',
            parameters: { attribute: 'exptl.method', operator: 'exact_match', value },
          }));
          filters.push(nodes.length === 1 ? nodes[0] : { type: 'group', logical_operator: 'or', nodes });
        }

        if (args.resolution_range) {
          const [min, max] = args.resolution_range.split('-').map(Number);
          if (!/^\d+(?:\.\d+)?-\d+(?:\.\d+)?$/.test(args.resolution_range) || min > max || max <= 0) {
            throw new Error('Expected a resolution range in ascending order');
          } else {
            filters.push({
              type: "terminal",
              service: "text",
              parameters: {
                attribute: "rcsb_entry_info.resolution_combined",
                operator: "range",
                value: {
                  from: min,
                  to: max,
                  include_lower: true,
                  include_upper: true
                }
              }
            });
          }
        }

        if (filters.length > 0) {
          searchQuery.query = {
            type: "group",
            logical_operator: "and",
            nodes: [searchQuery.query, ...filters]
          };
        }
      }

      const response = await this.rcsb_apiClient.post('/query', searchQuery);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(response.data, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error searching structures: ${error instanceof Error ? error.message : 'Unknown error'}`,
          },
        ],
        isError: true,
      };
    }
  }

  private async handleGetStructureInfo(args: any) {
    if (!isValidPDBIdArgs(args)) {
      throw new McpError(ErrorCode.InvalidParams, 'Invalid PDB ID arguments');
    }

    try {
      const pdbId = args.pdb_id.toLowerCase();
      const format = args.format || 'json';

      if (format === 'json') {
        const response = await this.apiClient.get(`/core/entry/${pdbId}`);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(response.data, null, 2),
            },
          ],
        };
      } else {
        // Handle file format downloads
        const baseUrl = 'https://files.rcsb.org/download';
        const extension = format === 'mmcif' ? 'cif' : format;
        const url = `${baseUrl}/${pdbId}.${extension}`;

        const response = await download(url);
        return {
          content: [
            {
              type: 'text',
              text: response.data,
            },
          ],
        };
      }
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error fetching structure info: ${error instanceof Error ? error.message : 'Unknown error'}`,
          },
        ],
        isError: true,
      };
    }
  }

  private async handleDownloadStructure(args: any) {
    if (!isValidDownloadArgs(args)) {
      throw new McpError(ErrorCode.InvalidParams, 'Invalid download structure arguments');
    }

    try {
      const pdbId = args.pdb_id.toLowerCase();
      const format = args.format || 'pdb';
      const assemblyId = args.assembly_id;

      let url: string;
      if (assemblyId) {
        if (format === 'xml') throw new Error('XML assemblies are unavailable');
        const file = format === 'pdb' ? pdbId + '.pdb' + assemblyId : pdbId + '-assembly' + assemblyId + '.cif';
        url = 'https://files.rcsb.org/download/' + file;
      } else {
        const extension = format === 'mmcif' ? 'cif' : format;
        url = `https://files.rcsb.org/download/${pdbId}.${extension}`;
      }

      const response = await download(url);
      const body = response.data;
      const valid = typeof body === 'string' && (format === 'xml'
        ? /<(?:PDBx:)?datablock\b/i.test(body)
        : format === 'mmcif'
        ? /^data_\S+/im.test(body)
        : /^(?:HEADER|ATOM  |HETATM|MODEL )/m.test(body));
      if (!valid) throw new Error('Unexpected structure file format');

      return {
        content: [
          {
            type: 'text',
            text: `Structure file for ${args.pdb_id} (${format.toUpperCase()} format)${assemblyId ? ` - Assembly ${assemblyId}` : ''}:\n\n${response.data}`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error downloading structure: ${error instanceof Error ? error.message : 'Unknown error'}`,
          },
        ],
        isError: true,
      };
    }
  }

  private async handleSearchByUniprot(args: any) {
    if (!args || typeof args.uniprot_id !== 'string') {
      throw new McpError(ErrorCode.InvalidParams, 'Invalid UniProt search arguments');
    }

    try {
      const searchQuery = {
        query: {
          type: "terminal",
          service: "text",
          parameters: {
            attribute: "rcsb_polymer_entity_container_identifiers.reference_sequence_identifiers.database_accession",
            operator: "exact_match",
            value: args.uniprot_id
          }
        },
        return_type: "entry",
        request_options: {
          paginate: {
            start: 0,
            rows: args.limit || 25
          },
          results_content_type: ["experimental"]
        }
      };

      const response = await this.rcsb_apiClient.post('/query', searchQuery);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(response.data, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error searching by UniProt: ${error instanceof Error ? error.message : 'Unknown error'}`,
          },
        ],
        isError: true,
      };
    }
  }

  private async handleGetStructureQuality(args: any) {
    if (!isValidPDBIdArgs(args)) {
      throw new McpError(ErrorCode.InvalidParams, 'Invalid structure quality arguments');
    }

    try {
      const pdbId = args.pdb_id.toLowerCase();

      const entryResponse = await this.apiClient.get(`/core/entry/${pdbId}`);

      const entry = entryResponse.data;
      const refinement = entry.refine?.[0];
      const qualityData = {
        pdb_id: pdbId,
        resolution: entry.rcsb_entry_info?.resolution_combined?.[0] ?? null,
        r_work: refinement?.ls_R_factor_R_work ?? null,
        r_free: refinement?.ls_R_factor_R_free ?? null,
      };

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(qualityData, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error fetching structure quality: ${error instanceof Error ? error.message : 'Unknown error'}`,
          },
        ],
        isError: true,
      };
    }
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('PDB MCP server running on stdio');
  }
}

const server = new PDBServer();
server.run().catch(console.error);

import axios from 'axios';

axios.defaults.adapter = async config => {
  const { url } = config;
  if (url.startsWith('https://files.rcsb.org/') && config.timeout) return { data: '<html>maintenance</html>' };
  if (url === '/query') {
    const body = JSON.parse(config.data);
    if (body.query.type === 'group') return { data: { result_set: [], filter: body.query.nodes[1] } };
    return { config, status: 204, data: '', request: body };
  }
  if (url === '/core/entry/1abc') return { config, data: { rcsb_id: '1ABC',
    rcsb_entry_info: { resolution_combined: [1.5] }, refine: [{ ls_R_factor_R_work: 0.18 }] } };
  return { config, data: {} };
};

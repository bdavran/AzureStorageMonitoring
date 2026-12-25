/** Guards the promise that this product only reads the servers. Runs as part of `npm test`. */

const ALLOWED_SCOPES = ['vso.extension.data_write'];

const PAGE_RULES = [{ label: 'write request', pattern: /['"`](?:POST|PUT|PATCH|DELETE)['"`]|\.(?:set|create|update|delete)(?:Value|Documents?)\b/i }];

const COLLECTOR_RULES = [
  { label: 'deletes something', pattern: /\bRemove-(?!TypeData\b)\w+|[.:]Delete\(|(?:^|[\s;|&{(])(?:rm|del|rd|rmdir|erase|ri)\s/im },
  { label: 'runs a command on another server', pattern: /Invoke-Command|\bicm\s|(?:New|Enter)-PSSession|Invoke-Wmi\w+|Invoke-Cim\w+/i },
  { label: 'changes a server', pattern: /(?:Set|New)-(?:CimInstance|WmiInstance|Service|ItemProperty)|\b(?:Restart|Stop|Start)-\w+/i },
  { label: 'runs text as code', pattern: /Invoke-Expression|\biex\s/i },
  { label: 'depends on the language of the server', pattern: /\.To(?:Upper|Lower)\(\)/ },
  { label: 'is not plain ASCII', pattern: /[^\x00-\x7F]/ },
];

const apply = (rules) => (files) =>
  files.flatMap((file) =>
    rules.filter((rule) => rule.pattern.test(file.text)).map((rule) => `${file.path}: ${rule.label}`)
  );

export const findPageViolations = apply(PAGE_RULES);
export const findCollectorViolations = apply(COLLECTOR_RULES);

/** Every place in the collector that sends a request other than GET. */
export function findWriteRequests(files) {
  return files.flatMap((file) =>
    [...file.text.matchAll(/Method\s*=?\s*['"]?(Post|Put|Patch|Delete|Merge)\b/gi)].map((match) => `${file.path}: ${match[1]}`)
  );
}

export function checkScopes(manifest) {
  return (manifest.scopes ?? []).filter((s) => !ALLOWED_SCOPES.includes(s)).map((s) => `unexpected scope ${s}`);
}

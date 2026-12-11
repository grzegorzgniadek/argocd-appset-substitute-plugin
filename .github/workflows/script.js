const fs = require('fs');
const sarifFile = '${{ steps.anchore-scan.outputs.sarif }}';
const repoName = '${{ github.repository }}';
let sarif;
try {
    sarif = JSON.parse(fs.readFileSync(sarifFile, 'utf8'));
} catch (error) {
    console.log('Error reading SARIF file:', error);
    return;
}

const rules = sarif.runs[0]?.tool?.driver?.rules || [];
const results = sarif.runs[0]?.results || [];

if (results.length === 0) {
    console.log('No vulnerabilities found.');
    return;
}

const ruleMap = {};
for (const rule of rules) {
    ruleMap[rule.id] = rule;
}

// Deduplicate by ruleId and extract structured info
const seen = new Set();
const vulns = [];

for (const result of results) {
    if (seen.has(result.ruleId)) continue;
    seen.add(result.ruleId);
    const rule = ruleMap[result.ruleId] || {};
    const score = parseFloat(rule.properties?.['security-severity'] || '0');
    if (score < 7.0) continue; // Filter out low severity vulnerabilities
    const desc = rule.shortDescription?.text || result.ruleId;
    const fix = rule.help?.text || 'N/A';
    const packageName = fix.match(/Package:\s*([^\s\\]+)/)?.[1] || 'N/A';
    const version = fix.match(/Version:\s*([^\s\\]+)/)?.[1] || 'N/A';
    const fixVersion = fix.match(/Fix Version:\s*([^\s\\]+)/)?.[1] || 'N/A';
    const link = fix.match(/Link:\s*(\[[^\]]*\]\([^)]*\))/)?.[1] || 'N/A';
    const label = score >= 9.0 ? 'Critical' : 'High';
    vulns.push({ score, label, desc, packageName, version, fixVersion, link });
}
vulns.sort((a, b) => b.score - a.score);

const critical = vulns.filter(v => v.label === 'Critical');
const high = vulns.filter(v => v.label === 'High');

function buildTable(items) {
    let t = '| Score | Vulnerability | Package | Version | Fix Version | Link |\n'
    t += '|:-----:|---------|---------------|----------|----------|------|\n';
    for (const v of items) {
        t += `| ${v.score} | ${v.desc} | ${v.packageName} | ${v.version} | ${v.fixVersion} | ${v.link} |\n`;
    }
    return t;
}

function buildSection(title, emoji, items) {
    if (items.length === 0) return '';
    return `<details>\n<summary>${emoji} <strong>${items.length} ${title}</strong></summary>\n\n` +
        buildTable(items) + '\n</details>\n\n';
}

const marker = '<!-- anchore-scan-results -->';
const summary = [
    critical.length > 0 ? `🔴 ${critical.length} critical` : null,
    high.length > 0 ? `🟠 ${high.length} high` : null
].filter(Boolean).join(' . ');

const body = `${marker}\n### Vulnerability Scan Results\n\n` +
    `**${vulns.length}** unique vulnerabilities found.\n\n` +
    `> Only showing vulnerabilities with severity >= High.\n\n` +
    buildSection('Critical Vulnerabilities', '🔴', critical) +
    buildSection('High Vulnerabilities', '🟠', high) +
    `Scan powered by [Anchore Grype](https://github.com/anchore/grype) Full results can be found in the [Security tab](https://github.com/${repoName}/security)`;

const { data: comments } = await github.rest.issues.listComments({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: context.issue.number,
});

const existing = comments.find(c => c.body.includes(marker));
if (existing) {
    await github.rest.issues.updateComment({
        owner: context.repo.owner,
        repo: context.repo.repo,
        comment_id: existing.id,
        body: body,
    });
} else {
    await github.rest.issues.createComment({
        owner: context.repo.owner,
        repo: context.repo.repo,
        issue_number: context.issue.number,
        body: body,
    });
}

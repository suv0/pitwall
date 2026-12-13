import { execFileSync } from "node:child_process";

// Read-only. Keep lookup failures separate from the builder's authorization to act.
const count = n => Number.isSafeInteger(n) && n >= 0;
function selection(n) {
  return `p${n}:pullRequest(number:${n}){
    state headRefOid baseRefName mergeStateStatus reviewDecision
    baseRef{branchProtectionRule{requiresApprovingReviews requiredApprovingReviewCount requiresStatusChecks requiredStatusCheckContexts}}
    reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved}}
    commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){pageInfo{hasNextPage} nodes{
      ... on CheckRun{name status conclusion isRequired(pullRequestNumber:${n})}
      ... on StatusContext{context state isRequired(pullRequestNumber:${n})}
    }}}}}}
  }`;
}

function requiredChecks(names, commit) {
  const contexts = commit?.statusCheckRollup?.contexts;
  if (contexts?.pageInfo?.hasNextPage !== false || !Array.isArray(contexts.nodes))
    return commit?.statusCheckRollup === null ? [...names].map(name=>({name,state:"missing"})) : undefined;
  const results = new Map();
  for (const c of contexts.nodes) {
    if (typeof c?.isRequired !== "boolean") return;
    if (!c.isRequired) continue;
    const name = c.name ?? c.context;
    if (!name) return;
    names.add(name);
    const value = c.status && c.status !== "COMPLETED" ? "PENDING" : c.conclusion ?? c.state;
    const state = ["SUCCESS","NEUTRAL","SKIPPED"].includes(value) ? "pass"
      : ["PENDING","EXPECTED"].includes(value) ? "pending" : "fail";
    if (!results.has(name) || state !== "pass") results.set(name,state);
  }
  return [...names].map(name=>({name,state:results.get(name) ?? "missing"}));
}

export function facts(row, pr, rules) {
  if (!pr || !row.head || pr.headRefOid !== row.head || pr.baseRefName !== row.base ||
      pr.state !== "OPEN" || (pr.reviewDecision || null) !== (row.decision || null))
    return { stale:true };
  const out = {};
  const threads = pr.reviewThreads;
  if (threads?.pageInfo?.hasNextPage === false && Array.isArray(threads.nodes) &&
      threads.nodes.every(t=>typeof t?.isResolved==="boolean"))
    out.unresolvedThreads = threads.nodes.filter(t=>!t.isResolved).length;
  const classic = pr.baseRef?.branchProtectionRule;
  if ((classic !== null && (typeof classic?.requiresApprovingReviews !== "boolean" ||
      typeof classic?.requiresStatusChecks !== "boolean")) || !Array.isArray(rules) || rules.length >= 100) return out;
  let approvals = classic?.requiresApprovingReviews ? classic.requiredApprovingReviewCount : 0;
  const contexts = classic?.requiresStatusChecks ? classic.requiredStatusCheckContexts : [];
  if (!count(approvals) || !Array.isArray(contexts)) return out;
  const names = new Set(contexts);
  for (const rule of rules) {
    if (!rule?.type) return out;
    if (rule.type === "pull_request") {
      const n = rule.parameters?.required_approving_review_count;
      if (!count(n)) return out;
      approvals = Math.max(approvals,n);
    }
    if (rule.type === "required_status_checks") {
      const checks = rule.parameters?.required_status_checks;
      if (!Array.isArray(checks) || checks.some(c=>!c?.context)) return out;
      for (const c of checks) names.add(c.context);
    }
  }
  out.requiredApprovals = approvals;
  const commit = pr.commits?.nodes?.[0]?.commit;
  if (commit?.oid === row.head) out.requiredChecks = requiredChecks(names,commit);
  if (pr.mergeStateStatus === "CLEAN") out.protectionsSatisfied = true;
  else if (["BLOCKED","BEHIND","DIRTY"].includes(pr.mergeStateStatus)) out.protectionsSatisfied = false;
  return out;
}

export function verifyRows(rows, repo, gh) {
  const deadline = Date.now()+12000;
  gh ??= args => {
    const remaining = deadline-Date.now();
    if (remaining < 100) throw Error("Follow-up time budget used");
    return JSON.parse(execFileSync("gh",args,{timeout:Math.min(remaining,6000),
      encoding:"utf8", windowsHide:true, maxBuffer:8<<20,stdio:["ignore","pipe","pipe"]}));
  };
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return rows;
  const [owner,name] = repo.split("/");
  const policies = new Map();
  const candidates = rows.filter(r=>count(r.n) && r.n && r.base && r.head && !r.draft);
  if (candidates.length > 60) {
    const offset = (Math.floor(Date.now()/120000)*20) % candidates.length;
    candidates.push(...candidates.splice(0,offset));
  }
  // Bound the extra reads per scan. A partial response never certifies a PR.
  for (let i=0;i<Math.min(candidates.length,60);i+=20) {
    const batch = candidates.slice(i,i+20);
    const query = "query($o:String!,$r:String!){repository(owner:$o,name:$r){"+
      batch.map(r=>selection(r.n)).join(" ")+"}}";
    let response;
    try { response = gh(["api","graphql","-f","query="+query,"-f","o="+owner,"-f","r="+name]); }
    catch { break; }
    if (response?.errors?.length || !response?.data?.repository) continue;
    for (const row of batch) {
      if (!policies.has(row.base) && policies.size < 8) {
        policies.set(row.base,null);
        try { policies.set(row.base,gh(["api","repos/"+repo+"/rules/branches/"+encodeURIComponent(row.base)+"?per_page=100"])); }
        catch { /* Access denied or unavailable. Leave policy unknown. */ }
      }
      Object.assign(row,facts(row,response.data.repository["p"+row.n],policies.get(row.base)));
    }
  }
  return rows;
}

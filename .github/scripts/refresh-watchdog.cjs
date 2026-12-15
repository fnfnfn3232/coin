const WORKFLOW = 'auto-refresh-data.yml';
const INCIDENT_TITLE = '[자동 점검] 데이터 갱신 복구 필요';
const MARKER = '<!-- coin-refresh-monitor-v1 -->';
const STALE_MS = 30 * 60 * 1000;
const ACTIVE_MS = 20 * 60 * 1000;

function recoveryPlan(runs, now = Date.now(), { staleMs = STALE_MS, cooldownMs = 15 * 60000 } = {}) {
  const relevant = runs.filter(run => run.head_branch === 'main' && !['pull_request', 'pull_request_target'].includes(run.event));
  const stamp = run => Date.parse(run.run_started_at || run.created_at || '') || 0;
  const lastSuccess = Math.max(0, ...relevant.filter(run => run.status === 'completed' && run.conclusion === 'success')
    .map(run => Date.parse(run.updated_at || run.created_at || '') || 0));
  const busy = relevant.some(run => ['queued', 'pending', 'waiting', 'requested'].includes(run.status)
    || (run.status === 'in_progress' && now - stamp(run) < ACTIVE_MS));
  const stale = !lastSuccess || now - lastSuccess > staleMs;
  const lastAttempt = Math.max(0, ...relevant.map(stamp));
  return { stale, dispatch: stale && !busy && now - lastAttempt >= cooldownMs, busy };
}

async function updateIncident({ github, context, report, workflowId = WORKFLOW }) {
  const { owner, repo } = context.repo;
  const issues = await github.paginate(github.rest.issues.listForRepo, { owner, repo, state: 'open', per_page: 100, creator: 'github-actions[bot]' });
  const title = workflowId === WORKFLOW ? INCIDENT_TITLE : '[자동 점검] 거래소 공지 중계 복구 필요';
  const marker = workflowId === WORKFLOW ? MARKER : '<!-- coin-notice-relay-monitor-v1 -->';
  const open = issues.filter(issue => !issue.pull_request && issue.title === title && issue.body?.includes(marker));
  const affected = [...new Set(report.affected || [])].sort();
  if (affected.length) {
    const body = `${marker}\n자동 점검에서 반복되거나 장시간 지속된 갱신 장애를 확인했습니다.\n\n대상: ${affected.map(name => `\`${name}\``).join(', ')}\n\n마지막 정상 데이터는 유지하며 재시도와 검증된 예비 경로 전환을 계속합니다. 인증 정보나 원본 데이터는 이 이슈에 기록하지 않습니다.\n\n[자동 갱신 실행 기록](https://github.com/${owner}/${repo}/actions/workflows/${workflowId})\n\n정상 갱신이 확인되면 이 이슈는 자동 종료됩니다.`;
    if (!open.length) {
      await github.rest.issues.create({ owner, repo, title, body });
    } else if (open[0].body !== body) {
      await github.rest.issues.update({ owner, repo, issue_number: open[0].number, body });
    }
  } else if (report.state === 'healthy' && !(report.pending || []).length) {
    for (const issue of open) {
      await github.rest.issues.update({ owner, repo, issue_number: issue.number, state: 'closed', state_reason: 'completed' });
    }
  }
}

async function watchdog({ github, context, core, now = Date.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  workflowId = WORKFLOW, staleMs = STALE_MS, cooldownMs = 15 * 60000 }) {
  if (![WORKFLOW, 'exchange-notices.yml'].includes(workflowId)) throw new Error('unsupported_recovery_workflow');
  const incident = report => updateIncident({ github, context, report, workflowId });
  const { owner, repo } = context.repo;
  const { data: { workflow_runs: runs } } = await github.rest.actions.listWorkflowRuns({ owner, repo, workflow_id: workflowId, branch: 'main', per_page: 100 });
  const plan = recoveryPlan(runs, now, { staleMs, cooldownMs });
  if (!plan.stale) {
    core.info('Refresh workflow is current; no duplicate rebuild requested.');
    if (workflowId !== WORKFLOW) await incident({ state: 'healthy', affected: [] });
    return plan;
  }
  const { data: workflow } = await github.rest.actions.getWorkflow({ owner, repo, workflow_id: workflowId });
  // Respect an intentional operator stop; only recover GitHub's inactivity disablement.
  if (workflow.state === 'disabled_inactivity') {
    await github.rest.actions.enableWorkflow({ owner, repo, workflow_id: workflowId });
  } else if (workflow.state !== 'active') {
    core.warning(`Automatic restart skipped: ${workflow.state}`);
    await incident({ state: 'degraded', affected: ['refresh_workflow_disabled'] });
    return { ...plan, dispatch: false };
  }
  if (plan.dispatch) {
    try {
      await github.rest.actions.createWorkflowDispatch({ owner, repo, workflow_id: workflowId, ref: 'main',
        headers: { 'X-GitHub-Api-Version': '2026-03-10' } });
    } catch (error) {
      const transient = error.status === 429 || error.status >= 500 || /timeout|ECONN|Unexpected end of JSON/i.test(error.message || '');
      if (!transient) throw error;
      // A failed response may still have dispatched a run. Never blindly repeat a mutation.
      await sleep(2000);
      const { data: { workflow_runs: latest } } = await github.rest.actions.listWorkflowRuns({ owner, repo, workflow_id: workflowId, branch: 'main', per_page: 100 });
      const known = new Set(runs.map(run => run.id));
      const accepted = latest.some(run => run.id && !known.has(run.id) && run.head_branch === 'main'
        && !['pull_request', 'pull_request_target'].includes(run.event)
        && Date.parse(run.created_at || '') >= now - 60000);
      if (!accepted) {
        core.warning('Recovery dispatch response was inconclusive; no duplicate dispatch sent. The next watchdog tick will recheck.');
        await incident({ state: 'degraded', affected: ['refresh_dispatch_pending'] });
        return { ...plan, dispatch: false, pending: true };
      }
    }
    core.warning('Stale refresh detected; requested one recovery run.');
  }
  await incident({ state: 'degraded', affected: ['refresh_workflow_stale'] });
  return plan;
}

module.exports = { recoveryPlan, updateIncident, watchdog };

function describeSearch(run) {
  if (!run) return 'Choose your filters and start a search.';
  const part = run.plan[run.index];
  const scope = run.filters.roles.join(', ') + ' · ' + (run.filters.days === 1 ? 'Today' : 'Last ' + run.filters.days + ' days') + ' · ' + [run.filters.years || run.filters.level, run.filters.mode, ...(run.filters.locations || [])].join(' · ') +
    (run.filters.sites ? ' · ' + run.filters.sites.map(s => Platforms.names[s] || s).join(', ') : '');
  const progress = run.index + (run.index === 1 ? ' search completed' : ' searches completed') + (run.limit && run.status === 'Searching' ? ' (up to ' + run.limit + ')' : '') + ' · ' + run.keys.length + (run.keys.length === 1 ? ' matching job' : ' matching jobs');
  const current = run.status === 'Searching' && part ? ' · ' + part.keyword + ' in ' + (part.scope === 'International' ? 'international listings' : part.location) + ' on ' + (Platforms.names[part.site] || part.site) + ' (page ' + run.page + ')' : '';
  const exclusions = Object.entries(run.rejected || {}).sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => count + ' ' + reason);
  const summary = exclusions.length ? 'Excluded listing observations (' + exclusions.join(', ') + ').' : '';
  return run.status + current + ' — ' + progress + '. ' + scope + '. ' + [run.stopReason, summary, ...run.issues].filter(Boolean).join(' ');
}

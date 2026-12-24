// DOB NOW publishes a permit's cost as `estimated_job_costs`; our table and
// the client use `estimated_job_cost`. Every read from DOB goes through here:
// until December 24, 2026 the nightly sync didn't, so the table had no costs.
export function withJobCost<T extends { estimated_job_cost?: string; estimated_job_costs?: string }>(row: T): T {
  return row.estimated_job_cost === undefined && row.estimated_job_costs !== undefined
    ? { ...row, estimated_job_cost: row.estimated_job_costs }
    : row;
}

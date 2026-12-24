import * as os from 'node:os';
import * as tl from 'azure-pipelines-task-lib/task';
import { measureDisks } from './disks';
import { scanFolders } from './folders';
import { parseInputs } from './inputs';
import { Outcome, runMonitor } from './run';

const RESULTS: Record<Outcome, tl.TaskResult> = {
  succeeded: tl.TaskResult.Succeeded,
  issues: tl.TaskResult.SucceededWithIssues,
  failed: tl.TaskResult.Failed,
};

function requireVariable(name: string): string {
  const value = tl.getVariable(name);
  if (!value) throw new Error(`Agent variable ${name} is not available.`);
  return value;
}

async function main(): Promise<void> {
  try {
    const server = tl.getVariable('Agent.MachineName') || os.hostname();
    const { outcome, message } = await runMonitor({
      inputs: parseInputs((name) => tl.getInput(name, false)),
      identity: {
        server,
        agent: tl.getVariable('Agent.Name') || server,
        pool: tl.getVariable('Agent.PoolName') || '',
        os: `${os.type()} ${os.release()} (${os.arch()})`,
      },
      workFolder: requireVariable('Agent.WorkFolder'),
      homeDirectory: requireVariable('Agent.HomeDirectory'),
      tempDirectory: requireVariable('Agent.TempDirectory'),
      now: new Date(),
      measureDisks,
      scanFolders,
      addAttachment: tl.addAttachment,
      log: { info: (m) => console.log(m), warning: (m) => tl.warning(m) },
    });
    tl.setResult(RESULTS[outcome], message);
  } catch (error) {
    tl.setResult(tl.TaskResult.Failed, error instanceof Error ? error.message : String(error));
  }
  // A folder scan stuck on a dead network share would keep Node alive. Exit only once stdout is
  // flushed: pipe writes are asynchronous on Windows and the result line must reach the agent.
  process.stdout.write('', () => process.exit(0));
}

void main();

import { db } from "@/db";
import {
  auditTasks,
  improvementSuggestions,
  projectFiles,
  projects,
  qaFlows,
  repairRuns,
} from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import {
  AUDIT_FINDINGS,
  AUDIT_SUMMARY,
  IMPROVEMENT_TIMING_GUIDE,
  OPTIMAL_MODULES,
  UI_UX_LIBRARIES,
} from "@/lib/architecture-audit";
import { buildProjectMapContract } from "@/lib/mapper-engine";
import { externalProviderEnabled } from "@/lib/repair-routing";
import { WorkbenchClient } from "@/components/WorkbenchClient";
import type {
  AuditPayload,
  ProjectDetailPayload,
  ProjectSummary,
} from "@/components/types";
import { asc, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  await ensureSeeded();

  const [allProjects, allFlows, allFiles, allRepairs, tasks] = await Promise.all([
    db.select().from(projects).orderBy(asc(projects.id)),
    db.select().from(qaFlows).orderBy(asc(qaFlows.code)),
    db.select().from(projectFiles).orderBy(asc(projectFiles.filePath)),
    db.select().from(repairRuns).orderBy(desc(repairRuns.createdAt)),
    db.select().from(auditTasks).orderBy(asc(auditTasks.phase), asc(auditTasks.id)),
  ]);

  const summaries: ProjectSummary[] = allProjects.map((p) => {
    const pFlows = allFlows.filter((f) => f.projectId === p.id);
    const pFiles = allFiles.filter((f) => f.projectId === p.id);
    const pRepairs = allRepairs.filter((r) => r.projectId === p.id);
    return {
      ...p,
      counts: {
        total: pFlows.length,
        ok: pFlows.filter((f) => f.status === "OK").length,
        warning: pFlows.filter((f) => f.status === "ADVERTENCIA").length,
        failed: pFlows.filter((f) => f.status === "FALLIDO").length,
        selectors: pFiles.reduce(
          (sum, f) => sum + (f.extractedSelectors?.length ?? 0),
          0
        ),
        indexedFiles: pFiles.length,
        aiTokensUsed: pRepairs.reduce((s, r) => s + r.totalTokens, 0),
        tokensSaved: pRepairs.reduce((s, r) => s + r.tokensSaved, 0),
      },
    };
  });

  const activeProject = allProjects[0];
  const [files, flows, repairs, suggestions] = activeProject
    ? await Promise.all([
        db
          .select()
          .from(projectFiles)
          .where(eq(projectFiles.projectId, activeProject.id))
          .orderBy(asc(projectFiles.filePath)),
        db
          .select()
          .from(qaFlows)
          .where(eq(qaFlows.projectId, activeProject.id))
          .orderBy(asc(qaFlows.code)),
        db
          .select()
          .from(repairRuns)
          .where(eq(repairRuns.projectId, activeProject.id))
          .orderBy(desc(repairRuns.createdAt)),
        db
          .select()
          .from(improvementSuggestions)
          .where(eq(improvementSuggestions.projectId, activeProject.id))
          .orderBy(asc(improvementSuggestions.id)),
      ])
    : [[], [], [], []];

  const initialDetail: ProjectDetailPayload = {
    project: activeProject,
    files,
    flows,
    repairs,
    suggestions,
    contract: buildProjectMapContract(activeProject, files, flows, repairs, suggestions),
    groqEnvConfigured: Boolean(process.env.GROQ_API_KEY?.trim()),
    groqSecondaryConfigured: Boolean(process.env.GROQ_API_KEY_2?.trim()),
    externalProviderConfigured: externalProviderEnabled(),
  };

  const initialAudit: AuditPayload = {
    summary: AUDIT_SUMMARY,
    findings: AUDIT_FINDINGS,
    modules: OPTIMAL_MODULES,
    uiLibraries: UI_UX_LIBRARIES,
    timingGuide: IMPROVEMENT_TIMING_GUIDE,
    tasks,
  };

  return (
    <WorkbenchClient
      initialProjects={summaries}
      initialDetail={initialDetail}
      initialAudit={initialAudit}
    />
  );
}

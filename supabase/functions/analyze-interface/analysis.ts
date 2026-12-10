const skills = ["frontend", "backend", "ui_ux", "database", "qa", "devops"] as const;
type Skill = typeof skills[number];
const skillSet = new Set<string>(skills);

type AnalysisTask = {
  ref: string;
  title: string;
  description: string;
  required_skills: Skill[];
  depends_on: string[];
};

export type Analysis = { title: string; tasks: AnalysisTask[] };

export const analysisSchema = {
  type: "object",
  required: ["title", "tasks"],
  properties: {
    title: { type: "string" },
    tasks: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["ref", "title", "description", "required_skills", "depends_on"],
        properties: {
          ref: { type: "string" },
          title: { type: "string" },
          description: { type: "string" },
          required_skills: {
            type: "array",
            minItems: 1,
            items: { type: "string", enum: skills },
          },
          depends_on: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Se esperaba un objeto.");
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") ||
    !value.isWellFormed()) {
    throw new Error("Se esperaba texto válido.");
  }
  return value.trim();
}

function uniqueStrings(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("Se esperaba una lista.");
  const strings = value.map(requiredText);
  if (strings.length !== new Set(strings).size) throw new Error("Valores duplicados.");
  return strings;
}

export function parseAnalysis(value: unknown): Analysis {
  const plan = object(value);
  const title = requiredText(plan.title);
  if (!Array.isArray(plan.tasks) || !plan.tasks.length) throw new Error("Plan sin tareas.");

  const tasks = plan.tasks.map((value): AnalysisTask => {
    const task = object(value);
    const requiredSkills = uniqueStrings(task.required_skills);
    if (!requiredSkills.length || !requiredSkills.every((skill) => skillSet.has(skill))) {
      throw new Error("Habilidades inválidas.");
    }
    return {
      ref: requiredText(task.ref),
      title: requiredText(task.title),
      description: requiredText(task.description),
      required_skills: requiredSkills as Skill[],
      depends_on: uniqueStrings(task.depends_on),
    };
  });

  // Kahn's algorithm checks the graph without changing the plan's input order.
  const dependents = new Map<string, string[]>(tasks.map(({ ref }) => [ref, []]));
  if (dependents.size !== tasks.length) throw new Error("Referencias duplicadas.");
  const pending = new Map(tasks.map(({ ref, depends_on }) => [ref, depends_on.length]));
  for (const task of tasks) {
    for (const ref of task.depends_on) {
      const next = dependents.get(ref);
      if (!next) throw new Error("Dependencia inexistente.");
      if (ref === task.ref) throw new Error("Autorreferencia.");
      next.push(task.ref);
    }
  }

  const ready = tasks.filter((task) => !task.depends_on.length).map((task) => task.ref);
  for (let index = 0; index < ready.length; index++) {
    for (const ref of dependents.get(ready[index])!) {
      const count = pending.get(ref)! - 1;
      pending.set(ref, count);
      if (count === 0) ready.push(ref);
    }
  }
  if (ready.length !== tasks.length) throw new Error("Dependencias circulares.");
  return { title, tasks };
}

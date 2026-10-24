/** 指定该题的学生才需要完成；没有有效名单时保持旧行为，即全组都需要完成。 */
export function homeworkRequiredPids(tdoc: any, uid: number) {
    const assignees = tdoc.problemAssignees || {};
    return (tdoc.pids || []).filter((pid: number) => {
        const picked: unknown = assignees[pid] ?? assignees[String(pid)];
        return !Array.isArray(picked) || !picked.length || picked.includes(uid);
    });
}

/** 合并同批作业时保留逐题名单；同题任一作业要求全组完成，则合并后仍要求全组完成。 */
export function mergedProblemAssignees(tdocs: any[]) {
    const states = new Map<number, { wholeGroup: boolean, uids: Set<number> }>();
    for (const tdoc of tdocs) {
        for (const pid of tdoc.pids || []) {
            if (!states.has(pid)) states.set(pid, { wholeGroup: false, uids: new Set() });
            const state = states.get(pid)!;
            const picked = tdoc.problemAssignees?.[pid] || tdoc.problemAssignees?.[String(pid)];
            if (!Array.isArray(picked) || !picked.length) {
                state.wholeGroup = true;
                state.uids.clear();
            } else if (!state.wholeGroup) {
                for (const uid of picked) state.uids.add(uid);
            }
        }
    }
    const out: Record<string, number[]> = {};
    for (const [pid, state] of states) {
        if (!state.wholeGroup && state.uids.size) out[pid] = [...state.uids];
    }
    return out;
}

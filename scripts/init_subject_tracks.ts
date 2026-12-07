/**
 * 存量账号学科权限（cpp / python / scratch）反推初始化脚本。
 *
 * 运行方式（在容器 /opt/hydro 目录下通过 hydrooj cli execute 调用）：
 *   # 仅预览清单（默认 dry-run，不写库）：
 *   hydrooj cli execute 'require("/opt/hydro/scripts/init_subject_tracks").run({ domainId: "system", apply: false })'
 *
 *   # 核对无误后落库（幂等：跳过已有非空 tracks 的账号）：
 *   hydrooj cli execute 'require("/opt/hydro/scripts/init_subject_tracks").run({ domainId: "system", apply: true })'
 */
import {
    db, DocumentModel, DomainModel, PERM, PRIV, SystemModel, TrainingModel, UserModel,
} from 'hydrooj';
import {
    inferTrackFromGroupName,
    inferTrackFromRecordLang,
    normalizeSubjectTrack,
    normalizeSubjectTracks,
    SUBJECT_TRACKS,
    type SubjectTrack,
} from '../packages/dtoj-ui/subjectTrackRules';

export interface InitTracksOptions {
    domainId?: string;
    apply?: boolean;
    includeGroups?: boolean;
}

export async function run(options: InitTracksOptions = {}) {
    const domainId = options.domainId || 'system';
    const apply = Boolean(options.apply);
    const includeGroups = options.includeGroups !== false;

    const rawStudentRole = SystemModel.get('default.userRole');
    const studentRole = typeof rawStudentRole === 'string' && rawStudentRole.trim()
        ? rawStudentRole.trim()
        : '学生';

    const dudocs = await DomainModel.getMultiUserInDomain(domainId, { join: true }).toArray();
    const uids = dudocs.map((d) => d.uid).filter((uid) => uid > 2);
    const udict = await UserModel.getList(domainId, uids);

    // 1. 预加载训练计划语言映射
    const trainingDocs = await TrainingModel.getMulti(domainId, {})
        .project<{ docId: any; dtoj?: { language?: string } }>({ docId: 1, 'dtoj.language': 1 })
        .toArray();
    const trainingLangById = new Map<string, SubjectTrack>();
    for (const t of trainingDocs) {
        trainingLangById.set(String(t.docId), normalizeSubjectTrack(t.dtoj?.language) || 'cpp');
    }

    // 2. 预加载所有用户的训练报名记录
    const enrollDocs = await db.collection('document.status')
        .find({ domainId, docType: DocumentModel.TYPE_TRAINING, enroll: 1, uid: { $in: uids } })
        .project<{ uid: number; docId: any }>({ uid: 1, docId: 1 })
        .toArray();
    const enrolledTracksByUid = new Map<number, Set<SubjectTrack>>();
    for (const row of enrollDocs) {
        const lang = trainingLangById.get(String(row.docId));
        if (!lang) continue;
        if (!enrolledTracksByUid.has(row.uid)) enrolledTracksByUid.set(row.uid, new Set());
        enrolledTracksByUid.get(row.uid)!.add(lang);
    }

    // 3. 预加载历史提交代码语言（按 uid × lang 聚合，轻量高效）
    const recordLangAgg = await db.collection('record').aggregate([
        { $match: { domainId, uid: { $in: uids } } },
        { $group: { _id: { uid: '$uid', lang: '$lang' } } },
    ]).toArray();
    const recordTracksByUid = new Map<number, Set<SubjectTrack>>();
    for (const row of recordLangAgg) {
        const uid = Number(row._id?.uid);
        const lang = inferTrackFromRecordLang(String(row._id?.lang || ''));
        if (!uid || !lang) continue;
        if (!recordTracksByUid.has(uid)) recordTracksByUid.set(uid, new Set());
        recordTracksByUid.get(uid)!.add(lang);
    }

    // 4. 预加载班级分组
    const groups = await UserModel.listGroup(domainId);
    const groupTracksByUid = new Map<number, Set<SubjectTrack>>();
    const groupPlans: Array<{ name: string; current: string; inferred: SubjectTrack }> = [];
    for (const g of groups) {
        const current = normalizeSubjectTrack((g as any).track) || '';
        const inferred = normalizeSubjectTrack((g as any).track) || inferTrackFromGroupName(g.name);
        if (inferred) {
            if (!current) groupPlans.push({ name: g.name, current, inferred });
            for (const uid of g.uids || []) {
                if (!groupTracksByUid.has(uid)) groupTracksByUid.set(uid, new Set());
                groupTracksByUid.get(uid)!.add(inferred);
            }
        }
    }

    const teacherPlans: Array<{ uid: number; uname: string; role: string; tracks: SubjectTrack[] }> = [];
    const studentPlans: Array<{
        uid: number;
        uname: string;
        tracks: SubjectTrack[];
        source: string;
    }> = [];
    let skippedExisting = 0;
    let skippedAdmin = 0;

    for (const dudoc of dudocs) {
        if (dudoc.uid <= 2) continue;
        const udoc = udict[dudoc.uid];
        if (!udoc || !udoc.hasPriv(PRIV.PRIV_USER_PROFILE)) continue;

        if (udoc.hasPriv(PRIV.PRIV_ALL) || udoc.hasPerm(PERM.PERM_EDIT_DOMAIN)) {
            skippedAdmin++;
            continue;
        }

        const existing = normalizeSubjectTracks((dudoc as any).tracks);
        if (existing.length) {
            skippedExisting++;
            continue;
        }

        const role = String(dudoc.role || 'default');
        const isTeacher = role !== studentRole && (
            udoc.hasPerm(PERM.PERM_MANAGE_GROUP, PERM.PERM_MANAGE_GROUP_ALL, PERM.PERM_MANAGE_STUDENT, PERM.PERM_EDIT_TRAINING)
            || /师|教|admin|teacher/i.test(role)
        );
        if (isTeacher) {
            teacherPlans.push({
                uid: dudoc.uid,
                uname: udoc.uname,
                role,
                tracks: [...SUBJECT_TRACKS],
            });
            continue;
        }

        const inferred = new Set<SubjectTrack>();
        const sources: string[] = [];
        for (const t of enrolledTracksByUid.get(dudoc.uid) || []) {
            inferred.add(t);
            if (!sources.includes('enroll')) sources.push('enroll');
        }
        for (const t of recordTracksByUid.get(dudoc.uid) || []) {
            inferred.add(t);
            if (!sources.includes('record')) sources.push('record');
        }
        for (const t of groupTracksByUid.get(dudoc.uid) || []) {
            inferred.add(t);
            if (!sources.includes('group')) sources.push('group');
        }
        if (!inferred.size) {
            inferred.add('cpp');
            sources.push('default-cpp');
        }
        studentPlans.push({
            uid: dudoc.uid,
            uname: udoc.uname,
            tracks: SUBJECT_TRACKS.filter((t) => inferred.has(t)),
            source: sources.join('+'),
        });
    }

    const comboCounts: Record<string, number> = {};
    for (const s of studentPlans) {
        const key = `${s.tracks.join(',')} (${s.source})`;
        comboCounts[key] = (comboCounts[key] || 0) + 1;
    }

    console.log('=== 存量学科权限初始化预览 ===');
    console.log(`域: ${domainId} | 模式: ${apply ? 'APPLY（落库）' : 'DRY-RUN（仅预览）'}`);
    console.log(`跳过管理员: ${skippedAdmin} | 跳过已有配置: ${skippedExisting}`);
    console.log(`待初始化教师 (${teacherPlans.length} 人):`, teacherPlans.map((t) => `${t.uname}(${t.role})->all`).join(', ') || '无');
    console.log(`待初始化学生 (${studentPlans.length} 人) 分布:`, comboCounts);
    if (includeGroups) {
        console.log(`待推断默认学科的班级 (${groupPlans.length} 个):`, groupPlans.map((g) => `${g.name}->${g.inferred}`).join(', ') || '无');
    }

    if (apply) {
        for (const t of teacherPlans) {
            // eslint-disable-next-line no-await-in-loop
            await DomainModel.setUserInDomain(domainId, t.uid, { tracks: t.tracks });
        }
        for (const s of studentPlans) {
            // eslint-disable-next-line no-await-in-loop
            await DomainModel.setUserInDomain(domainId, s.uid, { tracks: s.tracks });
        }
        if (includeGroups) {
            for (const g of groupPlans) {
                // eslint-disable-next-line no-await-in-loop
                await db.collection('user.group').updateOne(
                    { domainId, name: g.name },
                    { $set: { track: g.inferred } },
                );
            }
        }
        console.log(`✅ 写入完成：教师 ${teacherPlans.length} 人，学生 ${studentPlans.length} 人，班级 ${includeGroups ? groupPlans.length : 0} 个。`);
    }

    return {
        domainId,
        apply,
        skippedAdmin,
        skippedExisting,
        teachers: teacherPlans.length,
        students: studentPlans.length,
        groups: groupPlans.length,
        comboCounts,
    };
}

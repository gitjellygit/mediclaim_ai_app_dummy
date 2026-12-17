import express from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "../db.js";
import { requirePermission } from "../middleware/auth.js";
import { PERMISSIONS, hasPermission } from "../security/permissions.js";
import { managementAnalytics } from "../services/behavioralHealthManagement.js";
import { utilization, validateUsage, requestPerformance } from "../services/behavioralHealthMetrics.js";
import { assessBillingHandoff } from "../services/billingHandoff.js";
import { documentationRequestWhere, summarizeDocumentationRequests } from "../services/clinicalDocumentation.js";
import { TEAM_LEAD_ROLES, CLINICAL_ROLES, isEligibleTeamMember, canRouteClinical, resolveClinicalTarget } from "../services/teamAssignment.js";
import { generateSecureToken, hashPassword } from "../utils/security.js";
import {
  writeCriticalRequestAudit,
  writeRequestAudit
} from "../services/auditLog.js";
import {
  canRespondToClinicalRequest,
  isAssignableUser,
  isManagerRole,
  mentionsAreValid,
  shouldNotifyUser,
  validatePriorityOverride,
  validateUserAdministrationMutation,
  wouldRemoveActiveAdmin
} from "../services/operationsPolicy.js";

const router = express.Router();
const orgId = (req) => req.user.organizationId;

const ROLE_TEMPLATES = Object.freeze([
  "ADMIN",
  "CLAIMS_MANAGER",
  "CLAIMS_SPECIALIST",
  "DENIAL_SPECIALIST",
  "PRIOR_AUTH_SPECIALIST",
  "ACCOUNTANT",
  "CLINICAL_REVIEWER",
  "RECEPTIONIST",
  "AUDITOR",
  "PROVIDER",
  "CASHIER"
]);

const CLAIM_ASSIGNABLE_ROLES = new Set([
  "ADMIN",
  "CLAIMS_MANAGER",
  "CLAIMS_SPECIALIST",
  "DENIAL_SPECIALIST",
  "PRIOR_AUTH_SPECIALIST"
]);

const CLINICAL_ASSIGNEE_ROLES = new Set([
  "PROVIDER",
  "CLINICAL_REVIEWER"
]);

const CLINICAL_TYPES = new Set([
  "MISSING_DOCUMENTATION",
  "DIAGNOSIS_CLARIFICATION",
  "PROCEDURE_JUSTIFICATION",
  "MEDICAL_NECESSITY",
  "OPERATIVE_NOTE",
  "PROGRESS_NOTE",
  "SIGNATURE_ATTESTATION",
  "PRIOR_AUTH_EVIDENCE",
  "OTHER"
]);

function managerOnly(req, res, next) {
  if (!isManagerRole(req.user?.role)) {
    return res.status(403).json({ error: "Manager permission required" });
  }
  next();
}

async function claimFor(req, claimId) {
  return prisma.claim.findFirst({
    where: { id: claimId, organizationId: orgId(req), deletedAt: null }
  });
}

async function userFor(req, userId) {
  if (!userId) return null;
  return prisma.user.findFirst({
    where: { id: userId, organizationId: orgId(req) },
    select: { id: true, email: true, displayName: true, role: true, status: true, teamId: true }
  });
}

async function notify(tx, req, userId, payload) {
  if (!shouldNotifyUser(req.user.id, userId)) return;
  await tx.notification.create({
    data: {
      organizationId: orgId(req),
      userId,
      type: payload.type,
      title: payload.title,
      message: payload.message,
      claimId: payload.claimId || null
    }
  });
}

router.get("/roles", requirePermission(PERMISSIONS.USER_ADMIN), (_req, res) => {
  res.json({ items: ROLE_TEMPLATES });
});

router.get("/users", requirePermission(PERMISSIONS.USER_ADMIN), async (req, res) => {
  const items = await prisma.user.findMany({
    where: { organizationId: orgId(req) },
    select: {
      id: true,
      email: true,
      displayName: true,
      role: true,
      status: true,
      teamId: true,
      lastLoginAt: true,
      createdAt: true,
      team: { select: { id: true, name: true } },
      _count: { select: { assignedClaims: true } }
    },
    orderBy: [{ status: "asc" }, { email: "asc" }]
  });
  res.json({ items });
});

router.post("/users/invite", requirePermission(PERMISSIONS.USER_ADMIN), async (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    displayName: z.string().trim().min(1).max(120).nullable().optional(),
    role: z.enum(ROLE_TEMPLATES),
    teamId: z.string().trim().min(1).max(100).nullable().optional()
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid user invitation" });

  const email = parsed.data.email.toLowerCase().trim();
  if (await prisma.user.findUnique({ where: { email } })) {
    return res.status(409).json({ error: "A user with this email already exists" });
  }

  if (parsed.data.teamId) {
    const team = await prisma.team.findFirst({
      where: { id: parsed.data.teamId, organizationId: orgId(req), active: true }
    });
    if (!team) return res.status(400).json({ error: "Team not found" });
  }

  const setupToken = generateSecureToken(64);
  const tokenHash = crypto.createHash("sha256").update(setupToken).digest("hex");
  const unusablePassword = generateSecureToken(48);
  const passwordHash = await hashPassword(unusablePassword);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        organizationId: orgId(req),
        email,
        displayName: parsed.data.displayName || null,
        role: parsed.data.role,
        teamId: parsed.data.teamId || null,
        status: "INVITED",
        passwordHash
      },
      select: { id: true, email: true, displayName: true, role: true, status: true, teamId: true }
    });
    await tx.userInvite.create({
      data: { userId: created.id, tokenHash, expiresAt }
    });
    await writeCriticalRequestAudit(tx, req, {
      action: "USER_INVITED",
      entityType: "User",
      entityId: created.id,
      metadata: { operation: "invite", status: "INVITED" }
    });
    return created;
  });

  res.status(201).json({
    user,
    setupToken,
    expiresAt,
    note: "The setup token is shown once. The invited user chooses their own password."
  });
});

router.patch("/users/:id", requirePermission(PERMISSIONS.USER_ADMIN), async (req, res) => {
  const schema = z.object({
    displayName: z.string().trim().max(120).nullable().optional(),
    role: z.enum(ROLE_TEMPLATES).optional(),
    teamId: z.string().trim().min(1).max(100).nullable().optional(),
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional()
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid user update" });

  const existing = await userFor(req, req.params.id);
  if (!existing) return res.status(404).json({ error: "User not found" });

  if (parsed.data.teamId) {
    const team = await prisma.team.findFirst({
      where: { id: parsed.data.teamId, organizationId: orgId(req), active: true }
    });
    if (!team) return res.status(400).json({ error: "Team not found" });
  }

  let activeAdminCount = null;
  if (wouldRemoveActiveAdmin(existing, parsed.data)) {
    activeAdminCount = await prisma.user.count({
      where: { organizationId: orgId(req), role: "ADMIN", status: "ACTIVE" }
    });
  }
  const administrationError = validateUserAdministrationMutation({
    actorId: req.user.id,
    target: existing,
    patch: parsed.data,
    activeAdminCount
  });
  if (administrationError) {
    return res.status(administrationError.status).json({ error: administrationError.error });
  }

  const nextUser = { ...existing, ...parsed.data };
  const ledTeams = await prisma.team.findMany({ where: { organizationId: orgId(req), active: true, leadUserId: existing.id } });
  if (ledTeams.some(team => nextUser.teamId !== team.id || nextUser.status !== "ACTIVE" || !TEAM_LEAD_ROLES.has(nextUser.role))) {
    return res.status(409).json({ error: "Replace or remove this user as team lead before changing their team, role or status.", code: "TEAM_LEAD_REASSIGN_REQUIRED" });
  }
  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { id: existing.id },
      data: parsed.data,
      select: {
        id: true, email: true, displayName: true, role: true, status: true, teamId: true,
        team: { select: { id: true, name: true } }
      }
    });
    if (parsed.data.status === "SUSPENDED") {
      await tx.refreshToken.updateMany({
        where: { userId: existing.id, revoked: false },
        data: { revoked: true, revokedAt: new Date() }
      });
    }
    await writeCriticalRequestAudit(tx, req, {
      action: "USER_ADMIN_UPDATED",
      entityType: "User",
      entityId: existing.id,
      metadata: { operation: "update", status: user.status }
    });
    return user;
  });
  res.json(updated);
});

router.get("/teams", requirePermission(PERMISSIONS.OPERATIONS_VIEW), async (req, res) => {
  const items = await prisma.team.findMany({
    where: { organizationId: orgId(req), active: true },
    include: { _count: { select: { users: true } } },
    orderBy: { name: "asc" }
  });
  res.json({ items });
});

router.patch("/teams/:id/lead", requirePermission(PERMISSIONS.USER_ADMIN), async (req, res) => {
  const parsed = z.object({ leadUserId: z.string().min(1).nullable() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Select a valid team lead.", code:"INVALID_TEAM_LEAD" });
  try {
    const result = await prisma.$transaction(async tx => {
      const team = await tx.team.findFirst({ where: { id: req.params.id, organizationId: orgId(req), active: true } });
      if (!team) return { status:404,error:"This team is no longer available.",code:"TEAM_NOT_FOUND" };
      const lead = parsed.data.leadUserId ? await tx.user.findFirst({ where: { id: parsed.data.leadUserId, organizationId: orgId(req) } }) : null;
      if (parsed.data.leadUserId) {
        if (!lead) return {status:404,error:"Selected user was not found in your organization.",code:"LEAD_NOT_FOUND"};
        if (lead.status!=="ACTIVE") return {status:400,error:"The selected user must be active before becoming team lead.",code:"LEAD_NOT_ACTIVE"};
        if (lead.teamId!==team.id) return {status:400,error:"The selected user must belong to this team. Save their team membership first.",code:"LEAD_WRONG_TEAM"};
        if (!isEligibleTeamMember(lead,team,TEAM_LEAD_ROLES)) return {status:400,error:"The selected user's role is not eligible for team leadership.",code:"LEAD_ROLE_NOT_ELIGIBLE"};
      }
      const item = await tx.team.update({ where: { id: team.id }, data: { leadUserId: lead?.id || null } });
      await writeCriticalRequestAudit(tx, req, { action: "TEAM_LEAD_UPDATED", entityType: "Team", entityId: team.id, metadata: { operation: "team_lead", changedFields: ["leadUserId"] } });
      return {status:200,item};
    });
    if (result.status!==200) return res.status(result.status).json({error:result.error,code:result.code});
    res.json(result.item);
  } catch (error) {
    console.error("[team-lead-save]", {name:error?.name,code:error?.code || null});
    if (["P2021","P2022"].includes(error?.code)) return res.status(503).json({error:"Team lead database schema is not up to date. Apply committed migrations and restart the backend.",code:"TEAM_LEAD_SCHEMA_NOT_READY"});
    if (["P2003","P2025","P2034"].includes(error?.code)) return res.status(409).json({error:"Team or user changed during the update. Refresh and try again.",code:"TEAM_LEAD_CONFLICT"});
    return res.status(500).json({error:"Team lead could not be saved. No successful update was confirmed. Check the backend log for team-lead-save.",code:"TEAM_LEAD_SAVE_FAILED"});
  }
});

async function clinicalAssignmentContext(req, db = prisma) {
  const actor = await db.user.findFirst({ where: { id: req.user.id, organizationId: orgId(req), status: "ACTIVE" } });
  const teams = actor ? await db.team.findMany({
    where: { organizationId: orgId(req), active: true, ...(["ADMIN","CLAIMS_MANAGER"].includes(actor.role) ? {} : { leadUserId: actor.id, id: actor.teamId || "__NONE__" }) },
    orderBy: { name: "asc" }
  }) : [];
  const users = await db.user.findMany({ where: { organizationId: orgId(req), status: "ACTIVE", role: { in: [...CLINICAL_ROLES] }, teamId: { in: teams.map(t => t.id) } }, select: { id:true, organizationId:true, teamId:true, status:true, role:true, displayName:true, email:true } });
  return { actor, teams, users };
}

router.get("/clinical-assignment-options", requirePermission(PERMISSIONS.CLINICAL_VIEW), requirePermission(PERMISSIONS.DOCUMENT_VIEW), async (req,res) => {
  const { actor, teams, users } = await clinicalAssignmentContext(req);
  const items = teams.filter(t => canRouteClinical(actor,t,t.id)).map(t => ({
    id:t.id, name:t.name, leadUserId:t.leadUserId,
    members:users.filter(u => isEligibleTeamMember(u,t,CLINICAL_ROLES)).map(({id,displayName,email,role}) => ({id,displayName,email,role}))
  }));
  res.set("Cache-Control","no-store");
  res.json({ items, manager: Boolean(actor && ["ADMIN","CLAIMS_MANAGER"].includes(actor.role)) });
});

router.patch("/clinical-requests/:id/assignment", requirePermission(PERMISSIONS.CLINICAL_VIEW), requirePermission(PERMISSIONS.DOCUMENT_VIEW), async (req,res) => {
  const parsed = z.object({ teamId:z.string().min(1), memberId:z.string().min(1).nullable() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error:"Invalid clinical assignment"});
  const result = await prisma.$transaction(async tx => {
    const row = await tx.clinicalRequest.findFirst({ where:{ id:req.params.id, organizationId:orgId(req), claim:{ organizationId:orgId(req),deletedAt:null } }, include:{assignedToUser:{select:{teamId:true}}} });
    if (!row) return {status:404,error:"Clinical request not found"};
    if (row.status === "RESPONDED") return {status:409,error:"Responded requests cannot be reassigned"};
    const { actor,teams,users } = await clinicalAssignmentContext(req,tx);
    const team = teams.find(t=>t.id===parsed.data.teamId);
    if (!team || !canRouteClinical(actor,team,row.assignedTeamId || row.assignedToUser?.teamId)) return {status:403,error:"Only an administrator, claims manager or designated lead of the current team can assign this request"};
    const target = resolveClinicalTarget(team,users,parsed.data.memberId);
    if (!target) return {status:400,error:"Choose an active clinical team member or configure an eligible team lead"};
    const changed = await tx.clinicalRequest.updateMany({where:{id:row.id,organizationId:orgId(req),updatedAt:row.updatedAt,status:{not:"RESPONDED"}},data:{assignedTeamId:team.id,assignedToUserId:target.id}});
    if (changed.count !== 1) return {status:409,error:"Request changed; refresh and retry"};
    await notify(tx,req,target.id,{type:"CLINICAL_REQUEST",title:"Clinical documentation assigned",message:"A clinical documentation request was assigned to you.",claimId:row.claimId});
    await writeCriticalRequestAudit(tx,req,{claimId:row.claimId,action:"CLINICAL_REQUEST_ASSIGNMENT_UPDATED",entityType:"ClinicalRequest",entityId:row.id,metadata:{operation:parsed.data.memberId?"direct_assignment":"team_lead_assignment",changedFields:["assignedTeamId","assignedToUserId"]}});
    return {status:200,assignedTeamId:team.id,assignedToUserId:target.id};
  });
  res.status(result.status).json(result);
});

router.post("/teams", requirePermission(PERMISSIONS.USER_ADMIN), async (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).nullable().optional()
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid team" });
  const team = await prisma.team.create({
    data: { organizationId: orgId(req), name: parsed.data.name, description: parsed.data.description || null }
  });
  await writeCriticalRequestAudit(prisma, req, {
    action: "TEAM_CREATED", entityType: "Team", entityId: team.id, metadata: { operation: "create" }
  });
  res.status(201).json(team);
});

router.post("/claims/bulk-work", requirePermission(PERMISSIONS.CLAIM_EDIT), async (req, res) => {
  const schema = z.object({
    claimIds: z.array(z.string().min(1)).min(1).max(200),
    assignedToUserId: z.string().nullable().optional(),
    workTeam: z.string().trim().max(100).nullable().optional(),
    managerPriority: z.enum(["NORMAL", "HIGH", "URGENT"]).nullable().optional(),
    managerPriorityReason: z.string().trim().max(500).nullable().optional(),
    nextFollowUpAt: z.string().datetime({ offset: true }).nullable().optional(),
    holdReason: z.string().trim().max(500).nullable().optional(),
    holdUntil: z.string().datetime({ offset: true }).nullable().optional(),
    escalated: z.boolean().optional()
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid bulk work update" });

  const priorityError = validatePriorityOverride({
    role: req.user.role,
    managerPriority: parsed.data.managerPriority,
    managerPriorityReason: parsed.data.managerPriorityReason
  });
  if (priorityError) return res.status(priorityError.status).json({ error: priorityError.error });

  const claims = await prisma.claim.findMany({
    where: { id: { in: parsed.data.claimIds }, organizationId: orgId(req), deletedAt: null }
  });
  if (claims.length !== new Set(parsed.data.claimIds).size) {
    return res.status(404).json({ error: "One or more claims were not found in this organization" });
  }

  const assignee = parsed.data.assignedToUserId
    ? await userFor(req, parsed.data.assignedToUserId)
    : null;
  if (
    parsed.data.assignedToUserId &&
    (!isAssignableUser(assignee) || !CLAIM_ASSIGNABLE_ROLES.has(assignee.role))
  ) {
    return res.status(400).json({
      error: "Assignee must be an active claim-work user in this organization"
    });
  }

  if (parsed.data.workTeam) {
    const team = await prisma.team.findFirst({
      where: {
        organizationId: orgId(req),
        name: parsed.data.workTeam,
        active: true
      },
      select: { id: true }
    });
    if (!team) {
      return res.status(400).json({ error: "Work team must match an active team" });
    }
  }

  const now = Date.now();
  for (const [label, value] of [
    ["Next follow-up", parsed.data.nextFollowUpAt],
    ["Resume date", parsed.data.holdUntil]
  ]) {
    if (value && new Date(value).getTime() < now) {
      return res.status(400).json({ error: `${label} cannot be in the past` });
    }
  }
  if (parsed.data.holdUntil && !parsed.data.holdReason?.trim()) {
    return res.status(400).json({ error: "A hold reason is required when a resume date is set" });
  }

  await prisma.$transaction(async (tx) => {
    for (const claim of claims) {
      const data = {
        lastWorkedAt: new Date(),
        ...(Object.hasOwn(parsed.data, "assignedToUserId") ? { assignedToUserId: parsed.data.assignedToUserId } : {}),
        ...(Object.hasOwn(parsed.data, "workTeam") ? { workTeam: parsed.data.workTeam || null } : {}),
        ...(Object.hasOwn(parsed.data, "managerPriority") ? {
          managerPriority: parsed.data.managerPriority || null,
          managerPriorityReason: parsed.data.managerPriorityReason || null
        } : {}),
        ...(Object.hasOwn(parsed.data, "nextFollowUpAt") ? {
          nextFollowUpAt: parsed.data.nextFollowUpAt ? new Date(parsed.data.nextFollowUpAt) : null
        } : {}),
        ...(Object.hasOwn(parsed.data, "holdReason") ? { holdReason: parsed.data.holdReason || null } : {}),
        ...(Object.hasOwn(parsed.data, "holdUntil") ? {
          holdUntil: parsed.data.holdUntil ? new Date(parsed.data.holdUntil) : null
        } : {}),
        ...(Object.hasOwn(parsed.data, "escalated") ? {
          escalatedAt: parsed.data.escalated ? new Date() : null
        } : {})
      };
      await tx.claim.update({ where: { id: claim.id }, data });
      await tx.claimOwnershipHistory.create({
        data: {
          organizationId: orgId(req),
          claimId: claim.id,
          changedByUserId: req.user.id,
          previousAssigneeUserId: claim.assignedToUserId,
          newAssigneeUserId: Object.hasOwn(parsed.data, "assignedToUserId") ? parsed.data.assignedToUserId : claim.assignedToUserId,
          previousTeam: claim.workTeam,
          newTeam: Object.hasOwn(parsed.data, "workTeam") ? parsed.data.workTeam : claim.workTeam,
          previousPriority: claim.managerPriority,
          newPriority: Object.hasOwn(parsed.data, "managerPriority") ? parsed.data.managerPriority : claim.managerPriority,
          reason: parsed.data.managerPriorityReason || parsed.data.holdReason || null
        }
      });
      if (parsed.data.assignedToUserId) {
        await notify(tx, req, parsed.data.assignedToUserId, {
          type: "CLAIM_ASSIGNED",
          title: "Claim assigned to you",
          message: parsed.data.managerPriority === "URGENT" ? "An urgent claim was assigned to you." : "A claim was assigned to your work queue.",
          claimId: claim.id
        });
      }
    }
    await writeCriticalRequestAudit(tx, req, {
      action: "CLAIM_BULK_WORK_UPDATED",
      entityType: "Claim",
      metadata: {
        count: claims.length,
        operation: "bulk_work",
        reason: parsed.data.managerPriorityReason || parsed.data.holdReason || null
      }
    });
  });

  res.json({ updated: claims.length });
});

router.get("/claims/:id/comments", requirePermission(PERMISSIONS.CLAIM_VIEW), async (req, res) => {
  const claim = await claimFor(req, req.params.id);
  if (!claim) return res.status(404).json({ error: "Claim not found" });
  const items = await prisma.claimComment.findMany({
    where: { organizationId: orgId(req), claimId: claim.id },
    include: { authorUser: { select: { id: true, email: true, displayName: true, role: true } } },
    orderBy: { createdAt: "asc" }
  });
  res.json({ items });
});

router.post("/claims/:id/comments", requirePermission(PERMISSIONS.CLAIM_EDIT), async (req, res) => {
  const schema = z.object({
    body: z.string().trim().min(1).max(4000),
    mentionUserIds: z.array(z.string().min(1)).max(20).default([])
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid comment" });
  const claim = await claimFor(req, req.params.id);
  if (!claim) return res.status(404).json({ error: "Claim not found" });

  const mentions = parsed.data.mentionUserIds.length
    ? await prisma.user.findMany({
        where: { id: { in: parsed.data.mentionUserIds }, organizationId: orgId(req), status: "ACTIVE" },
        select: { id: true }
      })
    : [];
  if (!mentionsAreValid(parsed.data.mentionUserIds, mentions.map((item) => item.id))) {
    return res.status(400).json({ error: "All mentioned users must belong to this organization" });
  }

  const item = await prisma.$transaction(async (tx) => {
    const comment = await tx.claimComment.create({
      data: {
        organizationId: orgId(req), claimId: claim.id, authorUserId: req.user.id,
        body: parsed.data.body, mentionUserIds: parsed.data.mentionUserIds
      },
      include: { authorUser: { select: { id: true, email: true, displayName: true, role: true } } }
    });
    for (const mentioned of mentions) {
      await notify(tx, req, mentioned.id, {
        type: "MENTION",
        title: "You were mentioned on a claim",
        message: "A teammate mentioned you in an operational claim comment.",
        claimId: claim.id
      });
    }
    await writeRequestAudit(tx, req, {
      claimId: claim.id, action: "CLAIM_COMMENT_ADDED", entityType: "ClaimComment",
      entityId: comment.id, metadata: { count: parsed.data.mentionUserIds.length }
    });
    return comment;
  });
  res.status(201).json(item);
});

// Manager-only, tenant-scoped manually recorded authorization utilization.
router.get("/behavioral-management",requirePermission(PERMISSIONS.CLAIM_VIEW),requirePermission(PERMISSIONS.FINANCIAL_VIEW),requirePermission(PERMISSIONS.INSURANCE_VIEW),requirePermission(PERMISSIONS.CLINICAL_VIEW),managerOnly,async(req,res)=>{
 const [claims,users]=await Promise.all([
 prisma.claim.findMany({where:{organizationId:orgId(req),deletedAt:null},select:{id:true,assignedToUserId:true,status:true,claimSubmissionDate:true,payerName:true,payerEdiId:true,paidAmount:true,nextFollowUpAt:true,workDueAt:true,serviceLines:{select:{verified:true,cptHcpcsCode:true}},denialCases:{select:{id:true},take:1}},orderBy:[{createdAt:"desc"},{id:"asc"}],take:5001}),
 prisma.user.findMany({where:{organizationId:orgId(req)},select:{id:true,displayName:true,email:true},orderBy:{email:"asc"}})
 ]);
 const result=managementAnalytics(claims.slice(0,5000),users);
 await writeCriticalRequestAudit(prisma,req,{action:"BEHAVIORAL_MANAGEMENT_VIEWED",entityType:"Claim",metadata:{count:Math.min(claims.length,5000)}});
 res.set("Cache-Control","no-store");res.json({...result,truncated:claims.length>5000,scope:"ALL_ACTIVE_CLAIMS",asOf:new Date().toISOString()});
});

router.get("/authorization-utilization", requirePermission(PERMISSIONS.CLAIM_VIEW), requirePermission(PERMISSIONS.INSURANCE_VIEW), managerOnly, async(req,res)=>{
 const rows=await prisma.priorAuthCase.findMany({where:{organizationId:orgId(req),claim:{organizationId:orgId(req),deletedAt:null}},include:{usage:{where:{organizationId:orgId(req)},select:{quantity:true}}},orderBy:[{updatedAt:"desc"},{id:"asc"}],take:101});
 const items=rows.slice(0,100).map(a=>({id:a.id,claimId:a.claimId,approvedQuantity:a.approvedQuantity,quantityUnit:a.quantityUnit,effectiveFrom:a.effectiveFrom,effectiveTo:a.effectiveTo,authorizationStatus:a.status,...utilization(a)}));
 await writeCriticalRequestAudit(prisma,req,{action:"AUTHORIZATION_UTILIZATION_VIEWED",entityType:"PriorAuthCase",metadata:{count:items.length}});
 res.set("Cache-Control","no-store");res.json({items,truncated:rows.length>100});
});
const quantitySchema=z.object({approvedQuantity:z.number().int().positive().max(100000),quantityUnit:z.enum(["SESSION","UNIT"])}).strict();
const usageSchema=z.object({visitReference:z.string().trim().min(1).max(100),serviceDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v);return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v;}),quantity:z.number().int().positive().max(100000)}).strict();
router.patch("/authorization-utilization/:id", requirePermission(PERMISSIONS.PAYER_ACTION), managerOnly, async(req,res)=>{
 const parsed=quantitySchema.safeParse(req.body);if(!parsed.success)return res.status(400).json({error:"Enter an approved positive quantity and unit."});
 try{
 const result=await prisma.$transaction(async tx=>{
 const a=await tx.priorAuthCase.findFirst({where:{id:req.params.id,organizationId:orgId(req),claim:{organizationId:orgId(req),deletedAt:null}},include:{usage:true}});
 if(!a)return {status:404,error:"Authorization not found"};
 if(a.status!=="APPROVED"||!a.authorizationNo||!a.effectiveFrom||!a.effectiveTo)return {status:409,error:"Record approved authorization and validity dates first."};
 if(a.usage.length&&(a.quantityUnit!==parsed.data.quantityUnit||utilization(a).consumed>parsed.data.approvedQuantity))return {status:409,error:"Cannot change unit or reduce approved quantity below recorded use."};
 await tx.priorAuthCase.update({where:{id:a.id},data:parsed.data});
 await writeCriticalRequestAudit(tx,req,{claimId:a.claimId,action:"AUTHORIZATION_QUANTITY_UPDATED",entityType:"PriorAuthCase",entityId:a.id,metadata:{changedFields:["approvedQuantity","quantityUnit"]}});
 return {status:200};
 },{isolationLevel:"Serializable"});
 res.status(result.status).json(result);
 }catch(e){if(e.code==="P2034")return res.status(409).json({error:"Concurrent update. Refresh and retry."});throw e;}
});
router.post("/authorization-utilization/:id/usage",requirePermission(PERMISSIONS.PAYER_ACTION),managerOnly,async(req,res)=>{
 const parsed=usageSchema.safeParse(req.body);if(!parsed.success)return res.status(400).json({error:"Enter a unique visit reference, valid service date and positive quantity."});
 try{
 const result=await prisma.$transaction(async tx=>{
 const a=await tx.priorAuthCase.findFirst({where:{id:req.params.id,organizationId:orgId(req),claim:{organizationId:orgId(req),deletedAt:null}},include:{usage:true}});
 if(!a)return {status:404,error:"Authorization not found"};
 const existing=a.usage.find(x=>x.visitReference===parsed.data.visitReference);
 if(existing)return existing.quantity===parsed.data.quantity&&existing.serviceDate.toISOString().slice(0,10)===parsed.data.serviceDate?{status:200,replayed:true}:{status:409,error:"Visit reference already recorded with different details."};
 const error=validateUsage(a,parsed.data);if(error)return {status:409,error};
 const row=await tx.authorizationUsage.create({data:{organizationId:orgId(req),authorizationId:a.id,visitReference:parsed.data.visitReference,serviceDate:new Date(parsed.data.serviceDate),quantity:parsed.data.quantity,recordedByUserId:req.user.id}});
 await writeCriticalRequestAudit(tx,req,{claimId:a.claimId,action:"AUTHORIZATION_USAGE_RECORDED",entityType:"PriorAuthCase",entityId:a.id,metadata:{operation:"manual_usage",count:row.quantity}});
 return {status:201};
 },{isolationLevel:"Serializable"});
 res.status(result.status).json(result);
 }catch(e){if(["P2034","P2002"].includes(e.code))return res.status(409).json({error:"Concurrent or duplicate update. Refresh and retry."});throw e;}
});
router.get("/provider-request-performance",requirePermission(PERMISSIONS.CLINICAL_VIEW),requirePermission(PERMISSIONS.DOCUMENT_VIEW),managerOnly,async(req,res)=>{
 const [users,rows]=await Promise.all([
 prisma.user.findMany({where:{organizationId:orgId(req),role:{in:["PROVIDER","CLINICAL_REVIEWER"]}},select:{id:true,displayName:true,email:true,role:true},orderBy:{email:"asc"}}),
 prisma.clinicalRequest.findMany({where:{organizationId:orgId(req),claim:{organizationId:orgId(req),deletedAt:null}},select:{assignedToUserId:true,status:true,createdAt:true,resolvedAt:true,dueAt:true},orderBy:[{createdAt:"desc"},{id:"asc"}],take:5001})
 ]);
 const items=requestPerformance(users,rows.slice(0,5000));
 await writeCriticalRequestAudit(prisma,req,{action:"PROVIDER_REQUEST_PERFORMANCE_VIEWED",entityType:"ClinicalRequest",metadata:{count:items.length}});
 res.set("Cache-Control","no-store");res.json({items,truncated:rows.length>5000});
});

router.get("/billing-handoff", requirePermission(PERMISSIONS.CLAIM_VIEW), requirePermission(PERMISSIONS.CLINICAL_VIEW), requirePermission(PERMISSIONS.DOCUMENT_VIEW), requirePermission(PERMISSIONS.INSURANCE_VIEW), managerOnly, async (req,res) => {
  const [claims,rules] = await Promise.all([
    prisma.claim.findMany({where:{organizationId:orgId(req),deletedAt:null,status:{in:["DRAFT","NEEDS_REVIEW","READY"]}},include:{documents:true,serviceLines:true,clinicalRequests:{select:{status:true}}},orderBy:[{createdAt:"desc"},{id:"asc"}],take:101}),
    prisma.rule.findMany({where:{organizationId:orgId(req),deletedAt:null,enabled:true}})
  ]);
  const items = claims.slice(0,100).map(claim=>({claimId:claim.id,claimStatus:claim.status,dateOfService:claim.dateOfService,...assessBillingHandoff(claim,rules)}));
  await writeCriticalRequestAudit(prisma,req,{action:"BILLING_HANDOFF_VIEWED",entityType:"Claim",metadata:{count:items.length}});
  res.set("Cache-Control","no-store");
  res.json({items,truncated:claims.length>100});
});

router.get("/clinical-documentation", requirePermission(PERMISSIONS.CLINICAL_VIEW), requirePermission(PERMISSIONS.DOCUMENT_VIEW), async (req, res) => {
  const ledTeams = req.user.role === "PROVIDER" ? (await clinicalAssignmentContext(req)).teams.map(t => t.id) : [];
  const where = documentationRequestWhere(req.user, ledTeams);
  const rows = await prisma.clinicalRequest.findMany({
    where,
    select: {
      id: true, claimId: true, requestType: true, status: true, dueAt: true, createdAt: true,
      resolvedAt: true, assignedToUserId: true, assignedTeamId: true,
      assignedTeam: { select: { name: true } },
      assignedToUser: { select: { displayName: true, email: true, team: {select:{id:true,name:true}} } }
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 501
  });
  const truncated = rows.length > 500;
  const items = rows.slice(0, 500).map(({ assignedToUser, assignedTeam, ...row }) => ({
    ...row,
    claimId: hasPermission(req.user, PERMISSIONS.CLAIM_VIEW) ? row.claimId : null,
    assignee: assignedToUser?.displayName || assignedToUser?.email || null,
    teamName: assignedTeam?.name || assignedToUser?.team?.name || null,
    assignedTeamId: row.assignedTeamId || assignedToUser?.team?.id || null
  }));
  await writeCriticalRequestAudit(prisma, req, {
    action: "CLINICAL_DOCUMENTATION_VIEWED", entityType: "ClinicalRequest",
    metadata: { count: items.length }
  });
  res.set("Cache-Control", "no-store");
  res.json({ ...summarizeDocumentationRequests(items), truncated, scope: req.user.role === "PROVIDER" ? "ASSIGNED" : "ORGANIZATION" });
});

router.get("/clinical-requests", requirePermission(PERMISSIONS.CLINICAL_VIEW), async (req, res) => {
  const where = { organizationId: orgId(req) };
  if (req.query.mine === "true") where.assignedToUserId = req.user.id;
  if (req.query.status) where.status = String(req.query.status).toUpperCase();
  const items = await prisma.clinicalRequest.findMany({
    where,
    include: {
      claim: { select: { id: true, patientName: true, payerName: true, amount: true } },
      requestedByUser: { select: { email: true, displayName: true } },
      assignedToUser: { select: { email: true, displayName: true } }
    },
    orderBy: [{ status: "asc" }, { dueAt: "asc" }, { createdAt: "desc" }]
  });
  res.json({ items });
});

router.post("/clinical-requests", requirePermission(PERMISSIONS.CLAIM_EDIT), async (req, res) => {
  const schema = z.object({
    claimId: z.string().min(1),
    assignedToUserId: z.string().min(1).nullable().optional(),
    requestType: z.string().refine((v) => CLINICAL_TYPES.has(v)),
    requestText: z.string().trim().min(3).max(2000),
    dueAt: z.string().datetime({ offset: true }).nullable().optional()
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid clinical request" });
  const claim = await claimFor(req, parsed.data.claimId);
  if (!claim) return res.status(404).json({ error: "Claim not found" });
  const assignee = parsed.data.assignedToUserId ? await userFor(req, parsed.data.assignedToUserId) : null;
  if (
    parsed.data.assignedToUserId &&
    (!assignee || assignee.status !== "ACTIVE" || !CLINICAL_ASSIGNEE_ROLES.has(assignee.role))
  ) {
    return res.status(400).json({
      error: "Clinical assignee must be an active Provider or Clinical Reviewer"
    });
  }
  if (parsed.data.dueAt && new Date(parsed.data.dueAt).getTime() < Date.now()) {
    return res.status(400).json({ error: "Clinical request due date cannot be in the past" });
  }

  const item = await prisma.$transaction(async (tx) => {
    const created = await tx.clinicalRequest.create({
      data: {
        organizationId: orgId(req), claimId: claim.id, requestedByUserId: req.user.id,
        assignedToUserId: parsed.data.assignedToUserId || null,
        requestType: parsed.data.requestType, requestText: parsed.data.requestText,
        dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null
      }
    });
    await notify(tx, req, parsed.data.assignedToUserId, {
      type: "CLINICAL_REQUEST",
      title: "Clinical information requested",
      message: "A claims team member needs clinical information for a claim.",
      claimId: claim.id
    });
    await writeCriticalRequestAudit(tx, req, {
      claimId: claim.id, action: "CLINICAL_REQUEST_CREATED",
      entityType: "ClinicalRequest", entityId: created.id,
      metadata: { category: parsed.data.requestType, status: "OPEN" }
    });
    return created;
  });
  res.status(201).json(item);
});

router.patch("/clinical-requests/:id/respond", requirePermission(PERMISSIONS.CLINICAL_EDIT), async (req, res) => {
  const schema = z.object({
    responseText: z.string().trim().min(1).max(4000),
    status: z.enum(["RESPONDED", "UNABLE_TO_COMPLETE"]).default("RESPONDED")
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid clinical response" });
  const existing = await prisma.clinicalRequest.findFirst({
    where: { id: req.params.id, organizationId: orgId(req) }
  });
  if (!existing) return res.status(404).json({ error: "Clinical request not found" });
  if (!canRespondToClinicalRequest({
    actorId: req.user.id,
    actorRole: req.user.role,
    assignedToUserId: existing.assignedToUserId
  })) {
    return res.status(403).json({ error: "This clinical request is assigned to another user" });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const item = await tx.clinicalRequest.update({
      where: { id: existing.id },
      data: {
        responseText: parsed.data.responseText,
        status: parsed.data.status,
        resolvedAt: new Date()
      }
    });
    await notify(tx, req, existing.requestedByUserId, {
      type: "CLINICAL_RESPONSE",
      title: "Clinical request updated",
      message: "The clinical team responded to your request.",
      claimId: existing.claimId
    });
    await writeCriticalRequestAudit(tx, req, {
      claimId: existing.claimId, action: "CLINICAL_REQUEST_RESPONDED",
      entityType: "ClinicalRequest", entityId: existing.id,
      metadata: { status: item.status }
    });
    return item;
  });
  res.json(updated);
});

router.get("/saved-queues", requirePermission(PERMISSIONS.CLAIM_VIEW), async (req, res) => {
  const currentUser = await prisma.user.findFirst({
    where: { id: req.user.id, organizationId: orgId(req) },
    select: { teamId: true }
  });
  const candidates = await prisma.savedQueue.findMany({
    where: {
      organizationId: orgId(req),
      OR: [
        { ownerUserId: req.user.id },
        { sharedWithTeam: true }
      ]
    },
    orderBy: { updatedAt: "desc" }
  });
  const items = candidates.filter((item) => {
    if (item.ownerUserId === req.user.id) return true;
    const filters = item.filters && typeof item.filters === "object" ? item.filters : {};
    return Boolean(
      currentUser?.teamId &&
      filters._sharedTeamId &&
      filters._sharedTeamId === currentUser.teamId
    );
  });
  res.json({ items });
});

router.post("/saved-queues", requirePermission(PERMISSIONS.CLAIM_VIEW), async (req, res) => {
  const filtersSchema = z.object({
    query: z.string().max(100).optional(),
    status: z.string().max(80).optional(),
    work: z.string().max(80).optional(),
    filing: z.string().max(80).optional(),
    owner: z.string().max(120).optional(),
    followUp: z.string().max(80).optional(),
    sort: z.string().max(80).optional(),
    direction: z.enum(["asc", "desc"]).optional()
  }).strict();
  const schema = z.object({
    name: z.string().trim().min(1).max(100),
    filters: filtersSchema,
    sharedWithTeam: z.boolean().default(false)
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid saved queue" });

  const currentUser = await prisma.user.findFirst({
    where: { id: req.user.id, organizationId: orgId(req) },
    select: { teamId: true }
  });
  if (parsed.data.sharedWithTeam && !currentUser?.teamId) {
    return res.status(400).json({ error: "Join a team before sharing a saved queue with that team" });
  }

  const filters = {
    ...parsed.data.filters,
    ...(parsed.data.sharedWithTeam ? { _sharedTeamId: currentUser.teamId } : {})
  };
  const item = await prisma.savedQueue.create({
    data: {
      organizationId: orgId(req),
      ownerUserId: req.user.id,
      name: parsed.data.name,
      filters,
      sharedWithTeam: parsed.data.sharedWithTeam
    }
  });
  res.status(201).json(item);
});

router.delete("/saved-queues/:id", requirePermission(PERMISSIONS.CLAIM_VIEW), async (req, res) => {
  const existing = await prisma.savedQueue.findFirst({
    where: { id: req.params.id, organizationId: orgId(req), ownerUserId: req.user.id }
  });
  if (!existing) return res.status(404).json({ error: "Saved queue not found" });
  await prisma.savedQueue.delete({ where: { id: existing.id } });
  res.json({ success: true });
});

router.get("/notifications", requirePermission(PERMISSIONS.OPERATIONS_VIEW), async (req, res) => {
  const items = await prisma.notification.findMany({
    where: { organizationId: orgId(req), userId: req.user.id },
    orderBy: { createdAt: "desc" },
    take: 100
  });
  const unread = await prisma.notification.count({
    where: {
      organizationId: orgId(req),
      userId: req.user.id,
      readAt: null
    }
  });
  res.json({ items, unread });
});

router.patch("/notifications/:id/read", requirePermission(PERMISSIONS.OPERATIONS_VIEW), async (req, res) => {
  const existing = await prisma.notification.findFirst({
    where: { id: req.params.id, organizationId: orgId(req), userId: req.user.id }
  });
  if (!existing) return res.status(404).json({ error: "Notification not found" });
  const item = await prisma.notification.update({
    where: { id: existing.id },
    data: { readAt: existing.readAt || new Date() }
  });
  res.json(item);
});

router.get("/approvals", managerOnly, async (req, res) => {
  const items = await prisma.approvalRequest.findMany({
    where: { organizationId: orgId(req), ...(req.query.status ? { status: String(req.query.status).toUpperCase() } : {}) },
    include: {
      claim: { select: { id: true, patientName: true, payerName: true, amount: true } },
      requestedByUser: { select: { email: true, displayName: true } },
      reviewedByUser: { select: { email: true, displayName: true } }
    },
    orderBy: { createdAt: "desc" }
  });
  res.json({ items });
});

router.post("/approvals", requirePermission(PERMISSIONS.CLAIM_EDIT), async (req, res) => {
  const schema = z.object({
    claimId: z.string().min(1),
    requestType: z.enum(["WRITE_OFF", "LARGE_ADJUSTMENT", "CLOSE_RECOVERY", "ABANDON_APPEAL", "EXCEPTION_OVERRIDE"]),
    amount: z.number().positive().nullable().optional(),
    reason: z.string().trim().min(3).max(2000)
  }).strict().superRefine((value, ctx) => {
    if (["WRITE_OFF", "LARGE_ADJUSTMENT"].includes(value.requestType) && !(Number(value.amount) > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["amount"],
        message: "Amount is required for write-off and large-adjustment approvals"
      });
    }
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid approval request" });

  const activeDenialStatuses = [
    "OPEN", "ANALYZED", "CORRECTION_REQUIRED", "APPEAL_PREPARED", "APPEAL_SUBMITTED", "RESUBMITTED"
  ];
  const activeUnderpaymentStatuses = ["OPEN", "REVIEWING", "DISPUTE_PREPARED", "DISPUTE_SUBMITTED"];
  const claim = await prisma.claim.findFirst({
    where: { id: parsed.data.claimId, organizationId: orgId(req), deletedAt: null },
    include: {
      denialCases: {
        where: { status: { in: activeDenialStatuses } },
        select: { id: true, status: true }
      },
      underpaymentCase: { select: { id: true, status: true } }
    }
  });
  if (!claim) return res.status(404).json({ error: "Claim not found" });

  if (
    parsed.data.amount != null &&
    claim.amount != null &&
    Number(parsed.data.amount) > Number(claim.amount)
  ) {
    return res.status(400).json({ error: "Approval amount cannot exceed the claim amount" });
  }

  const hasActiveUnderpayment =
    claim.underpaymentCase &&
    activeUnderpaymentStatuses.includes(claim.underpaymentCase.status);
  const hasActiveRecovery = claim.denialCases.length > 0 || hasActiveUnderpayment;
  if (parsed.data.requestType === "CLOSE_RECOVERY" && !hasActiveRecovery) {
    return res.status(409).json({ error: "There is no active recovery case to close" });
  }
  if (parsed.data.requestType === "ABANDON_APPEAL" && claim.denialCases.length === 0) {
    return res.status(409).json({ error: "There is no active denial appeal to abandon" });
  }

  const duplicate = await prisma.approvalRequest.findFirst({
    where: {
      organizationId: orgId(req),
      claimId: claim.id,
      requestType: parsed.data.requestType,
      status: "PENDING"
    },
    select: { id: true }
  });
  if (duplicate) {
    return res.status(409).json({ error: "A matching approval request is already pending" });
  }

  const managers = await prisma.user.findMany({
    where: {
      organizationId: orgId(req),
      status: "ACTIVE",
      role: { in: ["ADMIN", "CLAIMS_MANAGER"] }
    },
    select: { id: true }
  });

  const item = await prisma.$transaction(async (tx) => {
    const created = await tx.approvalRequest.create({
      data: {
        organizationId: orgId(req),
        claimId: claim.id,
        requestedByUserId: req.user.id,
        requestType: parsed.data.requestType,
        amount: parsed.data.amount ?? null,
        reason: parsed.data.reason
      }
    });
    for (const manager of managers) {
      await notify(tx, req, manager.id, {
        type: "APPROVAL_REQUEST",
        title: "Manager approval requested",
        message: `${parsed.data.requestType.toLowerCase().replaceAll("_", " ")} requires review.`,
        claimId: claim.id
      });
    }
    await writeCriticalRequestAudit(tx, req, {
      claimId: claim.id,
      action: "APPROVAL_REQUEST_CREATED",
      entityType: "ApprovalRequest",
      entityId: created.id,
      metadata: {
        requestType: parsed.data.requestType,
        amount: parsed.data.amount ?? null,
        operation: "create"
      }
    });
    return created;
  });
  res.status(201).json(item);
});

router.patch("/approvals/:id/decision", managerOnly, async (req, res) => {
  const schema = z.object({
    decision: z.enum(["APPROVED", "REJECTED", "RETURNED"]),
    reason: z.string().trim().max(2000).nullable().optional()
  }).strict();
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid approval decision" });
  if (
    ["REJECTED", "RETURNED"].includes(parsed.data.decision) &&
    !parsed.data.reason?.trim()
  ) {
    return res.status(400).json({ error: "A decision reason is required when rejecting or returning a request" });
  }

  const existing = await prisma.approvalRequest.findFirst({
    where: { id: req.params.id, organizationId: orgId(req), status: "PENDING" }
  });
  if (!existing) return res.status(404).json({ error: "Pending approval request not found" });
  if (
    parsed.data.decision === "APPROVED" &&
    ["WRITE_OFF", "LARGE_ADJUSTMENT"].includes(existing.requestType) &&
    !(Number(existing.amount) > 0)
  ) {
    return res.status(409).json({ error: "This financial approval has no executable amount" });
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (parsed.data.decision === "APPROVED") {
      if (["WRITE_OFF", "LARGE_ADJUSTMENT"].includes(existing.requestType)) {
        const claim = await tx.claim.findUnique({
          where: { id: existing.claimId },
          select: { amount: true, deductionAmount: true }
        });
        const nextDeduction = Math.min(
          Number(claim?.amount || 0),
          Number(claim?.deductionAmount || 0) + Number(existing.amount || 0)
        );
        await tx.claim.update({
          where: { id: existing.claimId },
          data: { deductionAmount: nextDeduction }
        });
      } else if (existing.requestType === "CLOSE_RECOVERY") {
        await tx.denialCase.updateMany({
          where: {
            claimId: existing.claimId,
            status: {
              in: ["OPEN", "ANALYZED", "CORRECTION_REQUIRED", "APPEAL_PREPARED", "APPEAL_SUBMITTED", "RESUBMITTED"]
            }
          },
          data: { status: "CLOSED" }
        });
        await tx.underpaymentCase.updateMany({
          where: {
            claimId: existing.claimId,
            status: { in: ["OPEN", "REVIEWING", "DISPUTE_PREPARED", "DISPUTE_SUBMITTED"] }
          },
          data: { status: "CLOSED", resolvedAt: new Date() }
        });
      } else if (existing.requestType === "ABANDON_APPEAL") {
        await tx.denialCase.updateMany({
          where: {
            claimId: existing.claimId,
            status: { in: ["ANALYZED", "APPEAL_PREPARED", "APPEAL_SUBMITTED", "RESUBMITTED"] }
          },
          data: { status: "CLOSED" }
        });
      }
    }

    const item = await tx.approvalRequest.update({
      where: { id: existing.id },
      data: {
        status: parsed.data.decision,
        decisionReason: parsed.data.reason || null,
        reviewedByUserId: req.user.id,
        reviewedAt: new Date()
      }
    });
    await notify(tx, req, existing.requestedByUserId, {
      type: "APPROVAL_DECISION",
      title: "Approval request updated",
      message: `Your ${existing.requestType.toLowerCase().replaceAll("_", " ")} request was ${parsed.data.decision.toLowerCase()}.`,
      claimId: existing.claimId
    });
    await writeCriticalRequestAudit(tx, req, {
      claimId: existing.claimId,
      action: "APPROVAL_REQUEST_DECIDED",
      entityType: "ApprovalRequest",
      entityId: existing.id,
      metadata: {
        status: parsed.data.decision,
        requestType: existing.requestType,
        operation: parsed.data.decision === "APPROVED" ? "decision_and_execute" : "decision"
      }
    });
    return item;
  });
  res.json(updated);
});

router.get("/workload", managerOnly, async (req, res) => {
  const now = new Date();
  const users = await prisma.user.findMany({
    where: { organizationId: orgId(req), status: "ACTIVE" },
    select: {
      id: true, email: true, displayName: true, role: true, team: { select: { name: true } },
      assignedClaims: {
        where: {
          deletedAt: null,
          OR: [
            { status: { not: "PAID" } },
            {
              denialCases: {
                some: {
                  status: {
                    in: [
                      "OPEN",
                      "ANALYZED",
                      "CORRECTION_REQUIRED",
                      "APPEAL_PREPARED",
                      "APPEAL_SUBMITTED",
                      "RESUBMITTED"
                    ]
                  }
                }
              }
            },
            {
              underpaymentCase: {
                is: {
                  status: {
                    in: ["OPEN", "REVIEWING", "DISPUTE_PREPARED", "DISPUTE_SUBMITTED"]
                  }
                }
              }
            }
          ]
        },
        select: {
          id: true, managerPriority: true, workDueAt: true, nextFollowUpAt: true,
          escalatedAt: true, status: true
        }
      }
    },
    orderBy: { email: "asc" }
  });
  const items = users.map((user) => {
    const claims = user.assignedClaims;
    const dueDate = (c) => c.nextFollowUpAt || c.workDueAt;
    return {
      id: user.id, email: user.email, displayName: user.displayName, role: user.role,
      team: user.team?.name || null,
      open: claims.length,
      overdue: claims.filter((c) => dueDate(c) && new Date(dueDate(c)) < now).length,
      urgent: claims.filter((c) => c.managerPriority === "URGENT").length,
      escalated: claims.filter((c) => Boolean(c.escalatedAt)).length
    };
  });
  res.json({ items });
});

router.get("/claims/:id/ownership-history", requirePermission(PERMISSIONS.CLAIM_VIEW), async (req, res) => {
  const claim = await claimFor(req, req.params.id);
  if (!claim) return res.status(404).json({ error: "Claim not found" });
  const items = await prisma.claimOwnershipHistory.findMany({
    where: { organizationId: orgId(req), claimId: claim.id },
    include: { changedByUser: { select: { email: true, displayName: true } } },
    orderBy: { createdAt: "desc" },
    take: 100
  });
  const userIds = [...new Set(items.flatMap((item) => [
    item.previousAssigneeUserId,
    item.newAssigneeUserId
  ]).filter(Boolean))];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds }, organizationId: orgId(req) },
        select: { id: true, email: true, displayName: true }
      })
    : [];
  const names = new Map(users.map((user) => [
    user.id,
    user.displayName || user.email
  ]));
  res.json({
    items: items.map((item) => ({
      ...item,
      previousAssigneeName: item.previousAssigneeUserId
        ? names.get(item.previousAssigneeUserId) || "Former user"
        : "Unassigned",
      newAssigneeName: item.newAssigneeUserId
        ? names.get(item.newAssigneeUserId) || "Former user"
        : "Unassigned"
    }))
  });
});

export default router;

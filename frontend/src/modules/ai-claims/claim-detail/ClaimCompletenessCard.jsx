import React from "react";
import { AutoAwesome, ExpandLess, ExpandMore } from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Collapse,
  LinearProgress,
  Paper,
  Stack,
  Typography
} from "@mui/material";
import { provenanceChipColor } from "./claimDetailUtils.js";

export default function ClaimCompletenessCard({
  completeness,
  automation,
  onFixItem,
  claimStatus,
  completionChange
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [filter, setFilter] = React.useState("attention");

  if (!completeness) return null;

  const claimLocked = ["SUBMITTED", "DENIED", "PAID"].includes(claimStatus || "");
  const automationByField = new Map(
    (automation?.fields || []).map((item) => [item.field, item])
  );

  const autoFilledFields = (completeness.fields || []).filter((item) => {
    if (item.state !== "complete") return false;
    return automationByField.get(item.field)?.bucket === "automated";
  });

  const attentionFields = (completeness.fields || []).filter((item) =>
    ["missing", "review"].includes(item.state)
  );

  function showFilter(next) {
    setFilter(next);
    setExpanded(true);
  }

  function actionMeta(item) {
    if (item.fixTarget === "eligibility") {
      return {
        label: "Go to Eligibility",
        note: "Resolve this in Claim Journey."
      };
    }
    if (item.fixTarget === "prior-auth") {
      return {
        label: "Go to Prior Auth",
        note: "Resolve this in Claim Journey."
      };
    }
    if (item.fixTarget === "coding-review") {
      return {
        label: "Review codes",
        note: "A document-derived code is waiting for Accept, Change, or Reject."
      };
    }
    if (item.fixTarget === "serviceLines") {
      return {
        label: "Edit service line",
        note: null
      };
    }
    return {
      label: "Fix",
      note: claimLocked
        ? "Reopen or amend the claim before changing this field."
        : null
    };
  }

  const visibleFields =
    filter === "missing"
      ? (completeness.fields || []).filter((item) => item.state === "missing")
      : filter === "review"
      ? (completeness.fields || []).filter((item) => item.state === "review")
      : filter === "automated"
      ? autoFilledFields
      : attentionFields;
  const orderedFields = [...visibleFields].sort((a,b)=>Number(b.field==="claimForm")-Number(a.field==="claimForm") || Number(b.required)-Number(a.required));

  return (
    <Card sx={{ mb: 3 }} data-testid="claim-completeness-card">
      <CardContent>
        <Stack
          direction={{ xs: "column", md: "row" }}
          justifyContent="space-between"
          alignItems={{ xs: "stretch", md: "center" }}
          spacing={2}
        >
          <Box>
            <Typography variant="h6" fontWeight={700}>
              Claim Completion
            </Typography>
            <Typography variant="body2" color="text.secondary">
              One view of what is complete, missing, auto-filled, or waiting for review.
            </Typography>
          </Box>

          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            <Chip
              color={
                completeness.score >= 90
                  ? "success"
                  : completeness.score >= 70
                  ? "warning"
                  : "error"
              }
              label={`${completeness.score}% complete`}
            />
            <Chip
              icon={<AutoAwesome />}
              variant="outlined"
              clickable={autoFilledFields.length > 0}
              onClick={() => autoFilledFields.length && showFilter("automated")}
              label={`${autoFilledFields.length} auto-filled`}
            />
            <Chip
              clickable={completeness.missingFields > 0}
              color={completeness.missingFields ? "error" : "default"}
              variant={completeness.missingFields ? "filled" : "outlined"}
              onClick={() => completeness.missingFields && showFilter("missing")}
              label={`${completeness.missingFields} missing`}
            />
            <Chip
              clickable={completeness.reviewFields > 0}
              color={completeness.reviewFields ? "warning" : "default"}
              variant={completeness.reviewFields ? "filled" : "outlined"}
              onClick={() => completeness.reviewFields && showFilter("review")}
              label={`${completeness.reviewFields} need review`}
            />
          </Stack>

          <Button
            size="small"
            variant="text"
            endIcon={expanded ? <ExpandLess /> : <ExpandMore />}
            onClick={() => {
              if (!expanded) setFilter("attention");
              setExpanded((value) => !value);
            }}
            sx={{ flexShrink: 0 }}
          >
            {expanded ? "Collapse" : "Expand"}
          </Button>
        </Stack>

        <Stack spacing={1} sx={{mt:1.5}}>
          <Typography variant="body2" fontWeight={700}>{completeness.requiredCompleteFields ?? 0} of {completeness.requiredFields ?? 0} required fields complete · {completeness.recommendedReviewFields ?? 0} recommended fields to review</Typography>
          <Typography variant="caption" color="text.secondary">Overall completion includes applicable recommended fields. This is not submission readiness. Requirements may change when claim form, encounter type or authorization changes.</Typography>
          {completeness.claimForm===null && <Alert severity="info">Select the claim form first. Professional claims add rendering NPI and place of service; institutional claims add type of bill and revenue code.</Alert>}
          {completionChange && (completionChange.resolved.length>0 || completionChange.newlyRequired.length>0) && <Alert severity="info">{completionChange.resolved.length>0 && <Typography variant="body2">Completed: {completionChange.resolved.join(", ")}.</Typography>}{completionChange.newlyRequired.length>0 && <Typography variant="body2">Newly applicable requirements: {completionChange.newlyRequired.join(", ")}. These are additional requirements, not lost progress.</Typography>}</Alert>}
        </Stack>
        <Collapse in={expanded}>
          <LinearProgress
            variant="determinate"
            value={completeness.score}
            color={
              completeness.score >= 90
                ? "success"
                : completeness.score >= 70
                ? "warning"
                : "error"
            }
            sx={{ mt: 2, height: 8, borderRadius: 4 }}
          />

          <Stack
            direction={{ xs: "column", sm: "row" }}
            justifyContent="space-between"
            alignItems={{ xs: "stretch", sm: "center" }}
            spacing={1}
            sx={{ mt: 1.25, mb: 1.25 }}
          >
            <Typography variant="caption" color="text.secondary">
              {completeness.completeFields} of {completeness.applicableFields} applicable fields complete
            </Typography>

            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
              <Button
                size="small"
                variant={filter === "attention" ? "contained" : "text"}
                onClick={() => setFilter("attention")}
              >
                Needs attention
              </Button>
              <Button
                size="small"
                variant={filter === "missing" ? "contained" : "text"}
                disabled={completeness.missingFields === 0}
                onClick={() => setFilter("missing")}
              >
                Missing
              </Button>
              <Button
                size="small"
                variant={filter === "review" ? "contained" : "text"}
                disabled={completeness.reviewFields === 0}
                onClick={() => setFilter("review")}
              >
                Review
              </Button>
              <Button
                size="small"
                variant={filter === "automated" ? "contained" : "text"}
                disabled={autoFilledFields.length === 0}
                onClick={() => setFilter("automated")}
              >
                Auto-filled
              </Button>
            </Stack>
          </Stack>

          {visibleFields.length === 0 ? (
            <Typography variant="body2" color="success.main" fontWeight={700}>
              No fields match this filter.
            </Typography>
          ) : (
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: {
                  xs: "1fr",
                  sm: "repeat(2, minmax(0, 1fr))",
                  lg: "repeat(3, minmax(0, 1fr))"
                },
                gap: 1
              }}
            >
              {orderedFields.map((item) => {
                const automationItem = automationByField.get(item.field);
                const actionable = ["missing", "review"].includes(item.state);
                const action = actionMeta(item);

                return (
                  <Paper
                    key={item.field}
                    variant="outlined"
                    sx={{
                      p: 1.25,
                      borderColor: "divider"
                    }}
                  >
                    <Stack direction="row" justifyContent="space-between" spacing={1}>
                      <Box>
                        <Typography variant="body2" fontWeight={700}>
                          {item.label}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">{item.required ? "Required" : "Recommended"}</Typography>
                        {(item.reason || action.note) && (
                          <Typography variant="caption" color="text.secondary">
                            {item.reason || action.note}
                          </Typography>
                        )}
                      </Box>
                      <Chip
                        size="small"
                        variant={item.state === "complete" ? "outlined" : "filled"}
                        color={
                          item.state === "missing"
                            ? "error"
                            : item.state === "review"
                            ? "warning"
                            : automationItem?.bucket === "automated"
                            ? "success"
                            : "default"
                        }
                        label={
                          item.state === "missing"
                            ? "Missing"
                            : item.state === "review"
                            ? "Needs review"
                            : automationItem?.bucket === "automated"
                            ? "Auto-filled"
                            : "Complete"
                        }
                      />
                    </Stack>

                    {automationItem?.source && item.state === "complete" && (
                      <Chip
                        size="small"
                        variant="outlined"
                        color={provenanceChipColor(automationItem.source.source)}
                        label={automationItem.source.label || automationItem.source.source}
                        sx={{ mt: 0.75 }}
                      />
                    )}

                    {actionable && !claimLocked && (
                      <Button
                        size="small"
                        sx={{ mt: 0.75 }}
                        onClick={() => onFixItem(item)}
                      >
                        {action.label}
                      </Button>
                    )}
                  </Paper>
                );
              })}
            </Box>
          )}
        </Collapse>
      </CardContent>
    </Card>
  );
}

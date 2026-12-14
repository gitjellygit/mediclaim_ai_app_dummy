import {
  Box,
  Drawer,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText
} from "@mui/material";
import DescriptionIcon from "@mui/icons-material/Description";
import MonetizationOnIcon from "@mui/icons-material/MonetizationOn";
import BarChartIcon from "@mui/icons-material/BarChart";
import SettingsIcon from "@mui/icons-material/Settings";
import GroupsIcon from "@mui/icons-material/Groups";
import LogoutIcon from "@mui/icons-material/Logout";
import AccountTreeIcon from "@mui/icons-material/AccountTree";
import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWallet";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import PeopleAltIcon from "@mui/icons-material/PeopleAlt";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import HowToRegIcon from "@mui/icons-material/HowToReg";
import MedicalServicesIcon from "@mui/icons-material/MedicalServices";
import LocalHospitalIcon from "@mui/icons-material/LocalHospital";
import PaymentsIcon from "@mui/icons-material/Payments";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import SettingsInputComponentIcon from "@mui/icons-material/SettingsInputComponent";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { hasPermission, PERMISSIONS } from "../security/permissions.js";

export default function LeftNav({
  width = 206,
  mobileOpen = false,
  onMobileClose = () => {}
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { logout, user } = useAuth();

  async function handleLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  function isActivePath(path) {
    return location.pathname.startsWith(path);
  }

  function go(path) {
    navigate(path);
    onMobileClose();
  }

  function NavItem({ icon, label, path, isActive = false, planned = false }) {
    return (
      <ListItemButton
        onClick={planned ? undefined : () => go(path)}
        disabled={planned}
        sx={{
          mx: 0.75,
          my: 0.15,
          px: 1,
          minHeight: 36,
          borderRadius: 1,
          backgroundColor: isActive ? "rgba(255,255,255,0.12)" : "transparent",
          "&:hover": {
            backgroundColor: isActive
              ? "rgba(255,255,255,0.16)"
              : "rgba(255,255,255,0.06)"
          }
        }}
      >
        <ListItemIcon
          sx={{
            color: isActive ? "#fff" : "rgba(255,255,255,0.7)",
            minWidth: 32
          }}
        >
          {icon}
        </ListItemIcon>
        <ListItemText
          primary={label}
          secondary={planned ? "Planned" : undefined}
          secondaryTypographyProps={{
            fontSize: 9,
            lineHeight: 1,
            color: "rgba(255,255,255,0.46)",
            textTransform: "uppercase",
            letterSpacing: "0.04em"
          }}
          primaryTypographyProps={{
            noWrap: true,
            fontSize: 12.5,
            fontWeight: isActive ? 650 : 500
          }}
          sx={{
            color: isActive ? "#fff" : "rgba(255,255,255,0.82)"
          }}
        />
      </ListItemButton>
    );
  }

  const content = (
    <Box
      sx={{
        width,
        height: "100%",
        backgroundColor: "#102F47",
        color: "#fff",
        display: "flex",
        flexDirection: "column"
      }}
    >
      <Box
        sx={{
          px: 1.5,
          py: 1.4,
          borderBottom: "1px solid rgba(255,255,255,0.08)"
        }}
      >
        <Box sx={{ fontSize: 18, fontWeight: 800, letterSpacing: "0.08em" }}>
          PRISM
        </Box>
        <Box
          sx={{
            mt: 0.25,
            fontSize: 9.5,
            lineHeight: 1.35,
            letterSpacing: "0.045em",
            color: "rgba(255,255,255,0.62)",
            textTransform: "uppercase"
          }}
        >
          Payer & Revenue Intelligence
        </Box>
      </Box>

      <List dense sx={{ flex: 1, overflowY: "auto", py: 0.75 }}>
        {hasPermission(user, PERMISSIONS.CLAIM_VIEW) && (
          <NavItem
            icon={<DescriptionIcon />}
            label="Claims"
            path="/claims"
            isActive={isActivePath("/claims")}
          />
        )}
        {hasPermission(user, PERMISSIONS.INSURANCE_VIEW) && (
          <NavItem
            icon={<AccountTreeIcon />}
            label="Claim Journey"
            path="/journey"
            isActive={isActivePath("/journey")}
          />
        )}
        {hasPermission(user, PERMISSIONS.FINANCIAL_VIEW) && (
          <NavItem
            icon={<PaymentsIcon />}
            label="Patient Payments"
            path="/patient-payments"
            isActive={isActivePath("/patient-payments")}
          />
        )}
        {hasPermission(user, PERMISSIONS.RECOVERY_VIEW) && (
          <NavItem
            icon={<AccountBalanceWalletIcon />}
            label="Revenue Recovery"
            path="/revenue-recovery"
            isActive={
              isActivePath("/revenue-recovery") ||
              isActivePath("/denials") ||
              isActivePath("/payments")
            }
          />
        )}
        {hasPermission(user, PERMISSIONS.CLINICAL_VIEW) && (
          <NavItem
            icon={<MonetizationOnIcon />}
            label="Claim Work Queue"
            path="/approval"
            isActive={isActivePath("/approval")}
          />
        )}
        {hasPermission(user, PERMISSIONS.FINANCIAL_VIEW) && (
          <NavItem
            icon={<BarChartIcon />}
            label="Analytics"
            path="/analytics"
            isActive={isActivePath("/analytics")}
          />
        )}
        {hasPermission(user, PERMISSIONS.CLINICAL_VIEW) && hasPermission(user, PERMISSIONS.DOCUMENT_VIEW) && (
          <NavItem icon={<MedicalServicesIcon />} label="Clinical Documentation" path="/clinical-documentation" isActive={isActivePath("/clinical-documentation")} />
        )}
        {hasPermission(user, PERMISSIONS.OPERATIONS_VIEW) && (
          <NavItem
            icon={<GroupsIcon />}
            label="Operations"
            path="/operations"
            isActive={isActivePath("/operations")}
          />
        )}
        {hasPermission(user, PERMISSIONS.INTEGRATION_VIEW) && (
          <NavItem
            icon={<SettingsInputComponentIcon />}
            label="Integrations"
            path="/integrations"
            isActive={isActivePath("/integrations")}
          />
        )}
        {hasPermission(user, PERMISSIONS.AUDIT_VIEW) && (
          <NavItem
            icon={<FactCheckIcon />}
            label="Audit Trail"
            path="/audit"
            isActive={isActivePath("/audit")}
          />
        )}
        {user?.role === "ADMIN" && (
          <NavItem
            icon={<SettingsIcon />}
            label="Rules"
            path="/rules"
            isActive={isActivePath("/rules")}
          />
        )}

        <Box
          sx={{
            px: 1.5,
            pt: 1.5,
            pb: 0.45,
            mt: 0.75,
            borderTop: "1px solid rgba(255,255,255,0.10)",
            fontSize: 9,
            fontWeight: 800,
            letterSpacing: "0.08em",
            color: "rgba(255,255,255,0.5)",
            textTransform: "uppercase"
          }}
        >
          Future Billing Suite
        </Box>
        <NavItem icon={<PeopleAltIcon />} label="Patients" planned />
        <NavItem icon={<CalendarMonthIcon />} label="Scheduling" planned />
        <NavItem icon={<HowToRegIcon />} label="Check-In / Check-Out" planned />
        <NavItem icon={<MedicalServicesIcon />} label="Encounters" planned />
        <NavItem icon={<LocalHospitalIcon />} label="Charge Capture & Coding" planned />
        <NavItem icon={<PersonOutlineIcon />} label="Patient Portal" planned />
      </List>

      <Box sx={{ p: 0.75, borderTop: "1px solid rgba(255,255,255,0.2)" }}>
        <ListItemButton onClick={handleLogout} sx={{ borderRadius: 1 }}>
          <ListItemIcon sx={{ color: "#fff", minWidth: 34 }}>
            <LogoutIcon />
          </ListItemIcon>
          <ListItemText primary="Logout" />
        </ListItemButton>
      </Box>
    </Box>
  );

  return (
    <>
      <Drawer
        variant="permanent"
        open
        sx={{
          display: { xs: "none", md: "block" },
          "& .MuiDrawer-paper": {
            width,
            boxSizing: "border-box",
            borderRight: 0
          }
        }}
      >
        {content}
      </Drawer>

      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={onMobileClose}
        ModalProps={{ keepMounted: true }}
        sx={{
          display: { xs: "block", md: "none" },
          "& .MuiDrawer-paper": {
            width: Math.min(width, 280),
            boxSizing: "border-box",
            borderRight: 0
          }
        }}
      >
        {content}
      </Drawer>
    </>
  );
}

import React from "react";
import styles from "./AuthGate.module.css";

/**
 * Login gate. Two doors, because the two kinds of person arriving here want
 * very different things from us.
 *
 * A member or applicant is going to use the tools, and the tools need ESI
 * permissions. An outsider who just wants their corp tag on Discord needs
 * NONE — their character name is in the login token itself and the corp ticker
 * is public — so asking them for seven scopes was asking for six more than the
 * job requires. The guest button requests literally nothing, and says so.
 *
 * Nothing else. The screen deliberately does not list the tool's pages or what
 * paid guest access opens: leadership doesn't want non-members to see what is
 * here before they're in (a "What's inside" section did this until 0.147.0).
 */
export default function AuthGate({ ssoError, onLogin }) {
  return (
    <div className={styles.gate}>
      <div className={styles.gateBox}>
        <div className={styles.gateTitle}>CONDUIT</div>
        <div className={styles.gateSub}>Log in with EVE to continue</div>
        {ssoError && <div className={styles.errInline}>{ssoError}</div>}

        <div className={styles.choice}>
          <button className={styles.btnEve} onClick={() => onLogin("member")}>
            ▶ Member / applicant login
          </button>
          <div className={styles.choiceNote}>
            Full access for corp members and applicants.
          </div>
        </div>

        <div className={styles.choice}>
          <button className={styles.btnGuest} onClick={() => onLogin("guest")}>
            ▷ Guest login
          </button>
          <div className={styles.choiceNote}>
            <strong className={styles.noScopes}>No EVE permissions at all.</strong>{" "}
            Enough to link Discord and get your corp tag on your name.
          </div>
        </div>
      </div>
    </div>
  );
}

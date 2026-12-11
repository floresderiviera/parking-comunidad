> **Vigencia 11/12/2026:** El estado historico de este documento puede estar superado. [Estado actual](../ESTADO_OPERATIVO_2026-12-11.md).

# User manual — Parking Comunidad (feature update)

**Language:** English · **Editorial date:** 11 December 2026  
**Updated status:** PR #126 has been merged into `supabase-poc`, and migration `20261211143000` was applied and registered in the shared Supabase database. The new **Home screen swap shortcut** was merged into PRE through PR #127; E2E verification and PRO rollout remain separate. The pre-existing PDF/DOCX editions remain historic until regenerated.

## 1. Vehicle, parking slot and QR identity

A property can register more than two vehicles, but only **two cars may occupy the two parking slots simultaneously**. Every registered car in Active or Unassigned state keeps its own individual QR. The QR **identifies** a car; it does **not** grant parking permission by itself. Motorcycles follow a separate registration-plate-only process without a parking slot or QR.

| State | Slot | QR | Parking |
|---|---|---|---|
| **Activo / Active** (car) | Slot 1 or 2 | Individual valid QR | Allowed if other requirements are met |
| **Desasignado / Unassigned** | None | Keeps the same individual QR | **Not allowed** |
| **Suspendido / Suspended** | Released | Previous QR permanently revoked | Not allowed |
| **Baja / Deactivated** | Released | Previous QR permanently revoked | Not allowed |
| Motorcycle | None | No QR | Plate-based control |

## 2. Owner — registering a third car

1. Open **My vehicles → Add vehicle** and choose your property.
2. Enter the registration plate and vehicle details.
3. If both slots are taken, the new car is **Unassigned**; existing cars keep their slots.
4. Open **My vehicles → Actions → QR** to display/print its personal QR. The Unassigned car cannot park yet.

## 3. Owner — exchanging vehicles in a parking slot

1. Open **My vehicles** and select the Unassigned car.
2. Choose **Assign slot** and select Slot 1 or Slot 2.
3. Review the plate of the car currently occupying that slot; **confirm** if it must be released.
4. The selected car becomes Active with the slot; the previous occupant becomes Unassigned.
5. **Both cars retain their existing original QR tokens.** Never exchange printed QR codes between cars.

Slot changes apply only to authorised vehicles in the **same property** and only to Active/Unassigned cars. A suspended or deactivated car cannot be assigned a slot using this ordinary flow.

## 4. Owner — freeing a slot

Select **Release slot** for the relevant car and confirm. It becomes Unassigned, keeps its own QR and loses parking authorisation. Releasing a slot is **not** the same as suspension or deactivation.

## 5. ADMIN/ROOT — suspension, deactivation and reactivation

- **Suspension:** a disciplinary restriction, releasing the slot and permanently invalidating the old QR.
- **Deactivation (Baja):** removes a car from operational use and also revokes the old QR, but is not necessarily a sanction.
- **Reactivation:** the owner submits a **Vehicle activation request** with a reason; ADMIN approves or rejects. Approval generates a **new QR**. Cars return as Unassigned until a slot is allocated. The old QR never becomes valid again.
- Motorcycles remain plate-only.

These actions are subject to permissions and audit. Reactivation approval does not automatically displace another car from a parking slot.

## 6. Temporary registration plates

Temporary plates are for vehicles **not already registered in the same community**. A plate already listed as a regular vehicle plate is forbidden in Temporaries **in every state** (Active, Unassigned, Suspended, Deactivated). To use a registered third car, exchange a slot instead. The existing date, overlap, community and vehicle-active checks continue to apply.

## 7. CONTROL — scanning and plate lookup

- Active car, allocated slot and valid QR: may return **AUTHORISED**, subject to the remaining validation.
- Unassigned car with QR: must identify the vehicle while returning **VEHICLE UNASSIGNED**; no parking permission.
- QR revoked after suspension or deactivation: must never authorise. It may show not found once its old token is invalidated.
- A plate search and a QR scan are distinct events and must be recorded separately.

## 8. Quick questions

**Will I need to reprint QR codes when swapping cars during the summer?** No, each registered, non-sanctioned car keeps its own QR.

**Does a QR let my Unassigned vehicle park?** No. It needs a valid assigned slot.

**Can I register my third car as temporary?** No, not if its plate already exists in the community database.

**Can a Suspended car reuse its old QR after approval?** No. It receives a new token.

**Does this change email notifications?** No. This PR does not change emails or their operational gates.

## 9. Status and references

These are **proposed** user instructions and must not be used for live operation until PR #126 has passed CI, been merged and its specific SQL migration has been explicitly approved and applied. See [QR/slot technical contract](../VEHICLE_QR_SLOT_EXCHANGE_2026-12-11.md), [temporary plate restriction](../TEMPORARY_PLATE_REGISTERED_GUARD_2026-12-11.md), and [architecture decisions](../DECISIONS.md).

## 10. New Home → My properties swap shortcut (under review)

A **Swap vehicles** button is shown within each active property card on the **Home → My properties** section if that property has at least one Unassigned car with an active QR. It is not shown for properties without eligible reserve cars.

1. Open **Home → My properties**, then **Swap vehicles** on the correct property.
2. Select the reserved car's registration plate.
3. In the existing **Assign slot** form, choose Slot 1 or 2 and review the current occupant's plate.
4. Confirm the outgoing and incoming registration plates. The UI refreshes the database before submission and stops if the state or occupant changed.
5. The existing `assignVehicleSlot` RPC assigns the selected car, releases the previous occupant if needed, and preserves **both original QR identities**.
6. Check the vehicle states and verify that an Unassigned car is **not permitted to park**, despite retaining its QR.

This is **not** replacement, deactivation or a temporary registration. It does not generate a QR or change email/cron configuration. This Home shortcut was **merged into PRE via PR #127**, pending independent E2E verification and PRO rollout. Executing a real swap changes the live shared database.

**Temporary plates and states:** the Temporaries action is only available for **Active** regular vehicles. Deactivated, Suspended and Unassigned cars cannot create new temporary periods. Existing historical periods remain available for administrative review. A plate already registered as a regular vehicle in any state **must never** be accepted as temporary for another car. Historical invalid periods should be reviewed; deleting car records is not a valid fix.


## 11. Operational email notifications (controlled-release phase)

Parking Comunidad supports five event notifications: incident opening and closure, request creation and resolution (approval/rejection), and weekly administrator reports. Incident and request notifications use the **verified original owner** when available, with active community administrators copied; when no valid original owner exists, an administrator is used as the primary recipient. Messages include plate, property (or “No identificada” when unverified), local date and time.

An incident opening includes its **original photo** and a case link; a closing message links to the **authenticated official PDF** (no PDF attachment); weekly reports carry the XLSX attachment. Requests have no attachments. Resend acceptance does not prove delivery to an inbox.

**Operational status:** all five messages still require a real delivery test and explicitly authorised server activation. Older open incidents may be notified only through a separately gated, exact-ID reviewed queue, provided the incident is still open and not previously emailed. Historic closures and held events are never released automatically. This manual does not authorise changing email secrets, Cron or database migrations.

## 12. Current email status and recovery of open incidents (11 December 2026)

**Owners:** an incident marked `Abierta / Open` does not mean that an email has already been sent. Once approved, each eligible incident may be notified with the plate, reason, original Madrid date/time, original photo and authenticated case link. Unverified historic property identity is shown as **No identificada**. A plate can have several distinct incidents.

**ADMIN and ROOT:** the operator requests notice of **all incidents still Open, with no earliest-date limit**, after exact-ID review of recipient, original evidence and prior deliveries. The 11 December read-only inventory counted **54**: 14 live/approved/pending, 6 recovery/held/pending and 34 without a dispatch. Missing historic dispatches require a dedicated safe recovery method; held records are not automatically approved. Stale, merged or previously notified cases must not be sent blindly.

**ROOT test:** one incident-creation email for `1321LBC` reached the authorized technical inbox without CC. Temporary privileges were revoked. No operational emails to residents are thereby confirmed. The five planned messages are incident opening/closure, request creation/resolution and weekly XLSX report. Operational sending remains disabled. Official PDF download through the application was confirmed; closure notices provide authenticated links instead of PDF attachments. PR #127 was merged to PRE, with PRO and E2E status separate. [Current state](../ESTADO_OPERATIVO_2026-12-11.md). Historic DOCX/PDF editions require checked regeneration.

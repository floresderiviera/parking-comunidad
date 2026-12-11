# Parking Comunidad — User manual

**Shared edition for PRE and PRO · English · Updated: 11 December 2026**

This manual is maintained in GitHub. Preproduction and production both open **the same published manual**. Some features may be available only in PRE; those distinctions are stated explicitly below.

**Vehicle swap status:** PRs #126 and #127 are merged into PRE. Final end-to-end verification and rollout to PRO are separate. Changing real cars' parking slots affects the shared database.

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

The QR and parking-slot rules are integrated in PRE. Their inclusion in this shared manual does not mean they have already been published in PRO. See [QR/slot technical contract](../VEHICLE_QR_SLOT_EXCHANGE_2026-12-11.md), [temporary plate restriction](../TEMPORARY_PLATE_REGISTERED_GUARD_2026-12-11.md), and [architecture decisions](../DECISIONS.md).

## 10. New Home → My properties swap shortcut (available in PRE)

A **Swap vehicles** button is shown within each active property card on the **Home → My properties** section if that property has at least one Unassigned car with an active QR. It is not shown for properties without eligible reserve cars.

1. Open **Home → My properties**, then **Swap vehicles** on the correct property.
2. Select the reserved car's registration plate.
3. In the existing **Assign slot** form, choose Slot 1 or 2 and review the current occupant's plate.
4. Confirm the outgoing and incoming registration plates. The UI refreshes the database before submission and stops if the state or occupant changed.
5. The existing `assignVehicleSlot` RPC assigns the selected car, releases the previous occupant if needed, and preserves **both original QR identities**.
6. Check the vehicle states and verify that an Unassigned car is **not permitted to park**, despite retaining its QR.

This is **not** replacement, deactivation or a temporary registration. It does not generate a QR or change email/cron configuration. This Home shortcut was **merged into PRE via PR #127**, pending independent E2E verification and PRO rollout. Executing a real swap changes the live shared database.

**Temporary plates and states:** the Temporaries action is only available for **Active** regular vehicles. Deactivated, Suspended and Unassigned cars cannot create new temporary periods. Existing historical periods remain available for administrative review. A plate already registered as a regular vehicle in any state **must never** be accepted as temporary for another car. Historical invalid periods should be reviewed; deleting car records is not a valid fix.


## 11. Automatic email notifications

All five notification circuits have been **enabled in the shared backend** since 11 December 2026. The system checks pending events every 15 minutes, subject to Resend quotas, current case state and duplicate-send safeguards.

| Event | Email content |
|---|---|
| Incident created | Case details, original photo and application link. |
| Incident closed | Closure details and authenticated `PDF_URL` to download the official PDF from the application, **without attaching the PDF**. |
| Request created | Registration plate, property, local date/time and request link. |
| Request resolved | Approval/rejection result and request link. |
| Weekly report | Previous week's XLSX, sent only to Administration. |

**Recipients:** when an active, verified historical owner is available, the owner receives the message (To) and `info@serviciosintegralescymagest.com` is in CC. Otherwise, Administration is the only recipient (To), without CC. Weekly reports are sent only to Administration, without CC. Other ADMIN members keep their application access but are not automatically copied.

Messages include the registration plate, Madrid date/time and verified property. When a property cannot be identified, **No identificada** is shown. Requests are always associated with a property and a plate.

**Official PDF:** the closure email carries the existing link. The mail worker does not create or pre-check the PDF. Recipients sign in to the application, which downloads the PDF when available.

## 12. Historical incidents and delivery status

New events are eligible only after **11 December 2026, 22:08:19 Madrid time**. Older closures are not sent through the new-event circuit. Historical openings are recovered through a separate quota-limited queue; the last observed balance was **26 historical notices pending**, subject to change as processing continues.

Weekly reports are generated on Mondays from 08:00 Madrid time for the previous week. Resend acceptance does not prove that the message has reached an inbox, and quotas may delay processing.

The parking domain is enabled for **sending** via Resend, with incoming email disabled. PRE-only vehicle features will be released to PRO separately.

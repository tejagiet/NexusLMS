# Integrate NEXUS LMS into the college management system

The delivered application runs in standalone mode with its own SQL migration history (`database/migrations`). The integrated-mode design requires the existing NEXUS authentication and institutional API contracts. No production system or data is needed for the local demo.

## Authentication boundary

The API currently loads the actor from the standalone login and session tables. An institutional adapter should validate issuer, audience, expiry and signatures using the published NEXUS identity contract. It should project the stable external ID, permitted roles and department membership into the request actor. Store a mapping from the external ID to the local LMS reference. Keep names, email addresses and staff or student identity changes under the institutional directory.

## Academic mapping

Map institution, department, branch, batch, section, regulation, semester and subject IDs through a versioned institutional adapter. Retain stable LMS IDs for courses, learning activity, lessons and media. Assign mandatory enrollment from approved subject and roster mappings. Reconcile membership changes against current institutional data and preserve historical course records. Feature flags should select the production identity and institutional adapters only after an institutional review.

## Approval and rollout

1. Obtain the non-production endpoint, identity token schema, role definitions, external IDs and notification contract.
2. Map authority scopes with sample accounts across at least two departments.
3. Apply version-controlled LMS migrations to an independent staging database and verify mapping constraints.
4. Test session revocation, mixed roles, cross-department access and historical report visibility.
5. Review backup, migration, rollback and retention plans with the institution before any production change.

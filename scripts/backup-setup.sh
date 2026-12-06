#!/usr/bin/env bash
# Turns on backups for a LearnBridge Firebase project (tracker P10-11).
# Usage: scripts/backup-setup.sh <project-id> [storage-bucket]
# Needs the gcloud CLI, signed in as an owner of the project. Safe to run twice.
# Steps and restore instructions: docs/backup-recovery.md
set -euo pipefail

PROJECT="${1:?Usage: backup-setup.sh <project-id> [storage-bucket]}"
BUCKET="${2:-${PROJECT}.firebasestorage.app}"
LOCATION="africa-south1"

echo "== Firestore: point-in-time recovery (7 days) on $PROJECT"
gcloud firestore databases update --database='(default)' --enable-pitr --project="$PROJECT"

echo "== Firestore: daily backup, kept 7 days"
gcloud firestore backups schedules create --database='(default)' \
  --recurrence=daily --retention=7d --project="$PROJECT" || echo "(a daily schedule may already exist)"

echo "== Firestore: weekly backup, kept 14 weeks"
gcloud firestore backups schedules create --database='(default)' \
  --recurrence=weekly --day-of-week=SUN --retention=14w --project="$PROJECT" || echo "(a weekly schedule may already exist)"

echo "== Storage: soft delete 30 days and versioning on gs://$BUCKET"
gcloud storage buckets update "gs://$BUCKET" --soft-delete-duration=30d --versioning --project="$PROJECT"

echo
echo "Done. Check with:"
echo "  gcloud firestore backups schedules list --database='(default)' --project=$PROJECT"
echo "  gcloud firestore databases describe --database='(default)' --project=$PROJECT"
echo
echo "Manual step (needs a person to store the file safely, it holds password hashes):"
echo "  firebase auth:export users.json --format=json --project $PROJECT"
echo "Then do the restoration exercise in docs/backup-recovery.md and record it there."

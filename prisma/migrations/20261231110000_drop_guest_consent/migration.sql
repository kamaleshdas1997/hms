-- The guest's agreement to the ID photo being kept is no longer asked for, so the time of it is no longer kept.
alter table hms.guests drop column consent_at;

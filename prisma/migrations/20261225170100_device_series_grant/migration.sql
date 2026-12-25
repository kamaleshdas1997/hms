-- The app may read a device's bill series (never its secret), so a device can be told its own series.
grant select (bill_series) on hms.devices to hms_app;

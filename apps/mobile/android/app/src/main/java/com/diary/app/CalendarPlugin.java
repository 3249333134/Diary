package com.diary.app;

import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.provider.CalendarContract;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.Calendar;
import java.util.TimeZone;

/** 把日程写入系统日历（默认账户），权限按需申请。 */
@CapacitorPlugin(name = "CalendarPlugin", permissions = {
    @Permission(strings = {android.Manifest.permission.READ_CALENDAR, android.Manifest.permission.WRITE_CALENDAR}, alias = "calendar")
})
public class CalendarPlugin extends Plugin {

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (hasRequiredPermissions()) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        requestAllPermissions(call, "calendarPermissionCallback");
    }

    @PermissionCallback
    private void calendarPermissionCallback(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", hasRequiredPermissions());
        call.resolve(result);
    }

    @PluginMethod
    public void createEvent(PluginCall call) {
        if (!hasRequiredPermissions()) {
            call.reject("缺少日历权限");
            return;
        }
        String title = call.getString("title", "");
        String notes = call.getString("notes", "");
        String start = call.getString("start", "");
        String end = call.getString("end", "");
        boolean allDay = Boolean.TRUE.equals(call.getBoolean("allDay"));
        if (title.isEmpty() || start.isEmpty()) {
            call.reject("缺少标题或开始时间");
            return;
        }
        try {
            Calendar begin = parseLocal(start, allDay ? "00:00" : null);
            Calendar finish = parseLocal(end.isEmpty() ? start : end, allDay ? "23:59" : null);
            ContentValues values = new ContentValues();
            values.put(CalendarContract.Events.CALENDAR_ID, defaultCalendarId());
            values.put(CalendarContract.Events.TITLE, title);
            values.put(CalendarContract.Events.DESCRIPTION, notes);
            values.put(CalendarContract.Events.DTSTART, begin.getTimeInMillis());
            values.put(CalendarContract.Events.DTEND, finish.getTimeInMillis());
            values.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
            values.put(CalendarContract.Events.AVAILABILITY, CalendarContract.Events.AVAILABILITY_BUSY);
            Context context = getContext();
            long id = ContentUris.parseId(context.getContentResolver()
                .insert(CalendarContract.Events.CONTENT_URI, values));
            JSObject result = new JSObject();
            result.put("id", String.valueOf(id));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("写入日历失败: " + e.getMessage(), e);
        }
    }

    private Calendar parseLocal(String value, String fallbackTime) {
        String datePart = value.length() >= 10 ? value.substring(0, 10) : value;
        String timePart = fallbackTime != null ? fallbackTime
            : value.length() >= 16 ? value.substring(11, 16) : "09:00";
        String[] d = datePart.split("-");
        String[] t = timePart.split(":");
        Calendar calendar = Calendar.getInstance();
        calendar.set(Integer.parseInt(d[0]), Integer.parseInt(d[1]) - 1, Integer.parseInt(d[2]),
            t.length > 0 ? Integer.parseInt(t[0]) : 9, t.length > 1 ? Integer.parseInt(t[1]) : 0, 0);
        calendar.set(Calendar.MILLISECOND, 0);
        return calendar;
    }

    private long defaultCalendarId() {
        android.content.ContentResolver resolver = getContext().getContentResolver();
        android.database.Cursor cursor = null;
        try {
            cursor = resolver.query(
                CalendarContract.Calendars.CONTENT_URI,
                new String[]{CalendarContract.Calendars._ID},
                CalendarContract.Calendars.IS_PRIMARY + "=1", null, null);
            if (cursor != null && cursor.moveToFirst()) return cursor.getLong(0);
        } catch (Exception ignored) { /* 某些系统没有 IS_PRIMARY 列，走兜底 */ }
        finally { if (cursor != null) cursor.close(); }
        try {
            cursor = resolver.query(
                CalendarContract.Calendars.CONTENT_URI,
                new String[]{CalendarContract.Calendars._ID}, null, null, null);
            if (cursor != null && cursor.moveToFirst()) return cursor.getLong(0);
        } catch (Exception ignored) { /* 没有任何日历账户，自动创建本地日历 */ }
        finally { if (cursor != null) cursor.close(); }
        // 设备上没有任何日历时，创建一个离线的本地日历（以同步适配器身份写入）。
        try {
            ContentValues calendar = new ContentValues();
            calendar.put(CalendarContract.Calendars.ACCOUNT_NAME, "diary");
            calendar.put(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL);
            calendar.put(CalendarContract.Calendars.NAME, "diary");
            calendar.put(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, "独立日记");
            calendar.put(CalendarContract.Calendars.CALENDAR_COLOR, 0xFF2F7FC1);
            calendar.put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.CAL_ACCESS_OWNER);
            calendar.put(CalendarContract.Calendars.OWNER_ACCOUNT, "diary");
            calendar.put(CalendarContract.Calendars.SYNC_EVENTS, 1);
            android.net.Uri uri = CalendarContract.Calendars.CONTENT_URI.buildUpon()
                .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
                .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_NAME, "diary")
                .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
                .build();
            return ContentUris.parseId(resolver.insert(uri, calendar));
        } catch (Exception e) {
            return 1;
        }
    }
}

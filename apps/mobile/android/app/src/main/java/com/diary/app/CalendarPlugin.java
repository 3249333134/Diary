package com.diary.app;

import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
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

/** 把日程写入系统日历（默认账户）；改期、改提醒时按任务标识回写同一条事件。 */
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
        if (title == null || title.isEmpty()) {
            call.reject("缺少标题或开始时间");
            return;
        }
        try {
            ContentValues values = eventValues(call, true);
            String taskId = call.getString("taskId", "");
            if (taskId != null && !taskId.isEmpty()) values.put(CalendarContract.Events.UID_2445, uid(taskId));
            Context context = getContext();
            long id = ContentUris.parseId(context.getContentResolver()
                .insert(CalendarContract.Events.CONTENT_URI, values));
            writeReminder(id, reminderMinutes(call));
            JSObject result = new JSObject();
            result.put("id", String.valueOf(id));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("写入日历失败: " + e.getMessage(), e);
        }
    }

    /** 按 taskId 找回已建事件并覆盖内容/提醒；找不到时返回 updated=false，由前端决定新建。 */
    @PluginMethod
    public void updateEvent(PluginCall call) {
        if (!hasRequiredPermissions()) {
            call.reject("缺少日历权限");
            return;
        }
        String title = call.getString("title", "");
        if (title == null || title.isEmpty()) {
            call.reject("缺少标题或开始时间");
            return;
        }
        long id = resolveEventId(call);
        JSObject result = new JSObject();
        if (id < 0) {
            result.put("id", "");
            result.put("updated", false);
            call.resolve(result);
            return;
        }
        try {
            ContentValues values = eventValues(call, false);
            String taskId = call.getString("taskId", "");
            if (taskId != null && !taskId.isEmpty()) values.put(CalendarContract.Events.UID_2445, uid(taskId));
            getContext().getContentResolver().update(
                ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id), values, null, null);
            // 提醒必须整条替换：否则改期或改提前量后日历仍按旧提醒响铃
            replaceReminders(id, reminderMinutes(call));
            result.put("id", String.valueOf(id));
            result.put("updated", true);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("更新日历失败: " + e.getMessage(), e);
        }
    }

    /** 优先用记账 ID，再用写在 UID_2445 的任务标识，最后兼容旧版按标题接管。 */
    private long resolveEventId(PluginCall call) {
        String eventId = call.getString("eventId", "");
        if (eventId != null && !eventId.isEmpty()) {
            try {
                long candidate = Long.parseLong(eventId);
                if (eventExists(candidate)) return candidate;
            } catch (NumberFormatException ignored) { /* 落到标识查找 */ }
        }
        String taskId = call.getString("taskId", "");
        if (taskId != null && !taskId.isEmpty()) {
            long byUid = findByUid(uid(taskId));
            if (byUid >= 0) return byUid;
        }
        String legacyTitle = call.getString("legacyTitle", "");
        if (legacyTitle != null && !legacyTitle.isEmpty()) return findByTitle(legacyTitle);
        return -1;
    }

    private String uid(String taskId) { return "diary:" + taskId; }

    private int reminderMinutes(PluginCall call) {
        Integer value = call.getInt("reminderMinutes", -1);
        return value == null ? -1 : value;
    }

    private boolean eventExists(long id) {
        Cursor cursor = null;
        try {
            cursor = getContext().getContentResolver().query(CalendarContract.Events.CONTENT_URI,
                new String[]{CalendarContract.Events._ID}, CalendarContract.Events._ID + "=?",
                new String[]{String.valueOf(id)}, null);
            return cursor != null && cursor.moveToFirst();
        } catch (Exception ignored) { return false; }
        finally { if (cursor != null) cursor.close(); }
    }

    private long findByUid(String uid) {
        Cursor cursor = null;
        try {
            cursor = getContext().getContentResolver().query(CalendarContract.Events.CONTENT_URI,
                new String[]{CalendarContract.Events._ID},
                CalendarContract.Events.UID_2445 + "=?", new String[]{uid}, null);
            return cursor != null && cursor.moveToFirst() ? cursor.getLong(0) : -1;
        } catch (Exception ignored) { return -1; }
        finally { if (cursor != null) cursor.close(); }
    }

    /** 旧版没有写 UID_2445，只能按标题接管同日历下未标记的事件。 */
    private long findByTitle(String title) {
        Cursor cursor = null;
        try {
            cursor = getContext().getContentResolver().query(CalendarContract.Events.CONTENT_URI,
                new String[]{CalendarContract.Events._ID},
                "(" + CalendarContract.Events.UID_2445 + " IS NULL OR " + CalendarContract.Events.UID_2445 + "='')"
                    + " AND " + CalendarContract.Events.TITLE + "=? AND " + CalendarContract.Events.CALENDAR_ID + "=?",
                new String[]{title, String.valueOf(defaultCalendarId())},
                CalendarContract.Events.DTSTART + " DESC");
            return cursor != null && cursor.moveToFirst() ? cursor.getLong(0) : -1;
        } catch (Exception ignored) { return -1; }
        finally { if (cursor != null) cursor.close(); }
    }

    /** 把前端传来的本地日期时间转成事件字段；全天事件固定 00:00–23:59。 */
    private ContentValues eventValues(PluginCall call, boolean includeCalendarId) {
        String start = call.getString("start", "");
        String end = call.getString("end", "");
        boolean allDay = Boolean.TRUE.equals(call.getBoolean("allDay"));
        Calendar begin = parseLocal(start, allDay ? "00:00" : null);
        Calendar finish = parseLocal(end == null || end.isEmpty() ? start : end, allDay ? "23:59" : null);
        ContentValues values = new ContentValues();
        if (includeCalendarId) values.put(CalendarContract.Events.CALENDAR_ID, defaultCalendarId());
        values.put(CalendarContract.Events.TITLE, call.getString("title", ""));
        values.put(CalendarContract.Events.DESCRIPTION, call.getString("notes", ""));
        values.put(CalendarContract.Events.DTSTART, begin.getTimeInMillis());
        values.put(CalendarContract.Events.DTEND, finish.getTimeInMillis());
        values.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
        values.put(CalendarContract.Events.AVAILABILITY, CalendarContract.Events.AVAILABILITY_BUSY);
        values.put(CalendarContract.Events.ALL_DAY, allDay ? 1 : 0);
        return values;
    }

    private void replaceReminders(long id, int minutes) {
        try {
            getContext().getContentResolver().delete(CalendarContract.Reminders.CONTENT_URI,
                CalendarContract.Reminders.EVENT_ID + "=?", new String[]{String.valueOf(id)});
        } catch (Exception ignored) { /* 部分日历账户不允许提醒，事件本身仍有效 */ }
        writeReminder(id, minutes);
    }

    private void writeReminder(long id, int minutes) {
        if (minutes < 0) return;
        try {
            ContentValues reminder = new ContentValues();
            reminder.put(CalendarContract.Reminders.EVENT_ID, id);
            reminder.put(CalendarContract.Reminders.MINUTES, minutes);
            reminder.put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT);
            getContext().getContentResolver().insert(CalendarContract.Reminders.CONTENT_URI, reminder);
        } catch (Exception ignored) { /* 部分日历账户不允许提醒，事件本身仍有效 */ }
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

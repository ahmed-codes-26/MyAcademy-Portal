import GuardianAlerts from '../components/GuardianAlerts';
import PortalQuote from '../components/PortalQuote';
import { useState, useEffect, useRef, useCallback } from 'react';
import TeacherSidebar from '../components/TeacherSidebar';
import MobileHeader from '../components/MobileHeader';
import api from '../api/axios';
import { useToast } from '../context/toast';
import { ChevronLeft, ChevronRight, Check, Edit2, Calendar, Loader2, Trash2, X } from 'lucide-react';

export default function TeacherAttendancePage() {
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [currentCalendarMonth, setCurrentCalendarMonth] = useState(new Date());
  const [students, setStudents] = useState([]);
  const [attendanceDates, setAttendanceDates] = useState([]);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [deletingAttendance, setDeletingAttendance] = useState(false);
  const [sendAlerts, setSendAlerts] = useState(true);
  const [sending, setSending] = useState(false);
  const busy = loading || submitting || deletingAttendance || sending;
  const unmarked = students.filter(student => !student.status).length;
  const changes = students.filter(student => student.status && student.status !== student.savedStatus);
  const [loadFailed, setLoadFailed] = useState(false);

  const toast = useToast();
  const calendarRef = useRef(null);
  const [calendarOpen, setCalendarOpen] = useState(false);

  // Format date to local YYYY-MM-DD
  const formatLocalDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const handleResetAttendance = async () => {
    const dateStr = formatLocalDate(selectedDate);
    if (
      !window.confirm(
        `Are you sure you want to delete and reset the attendance record for ${dateStr}? This clears all recorded entries and linked message history for this date. It cannot recall messages already sent.`
      )
    ) {
      return;
    }

    setDeletingAttendance(true);
    try {
      await api.delete(`/teacher/attendance?date=${dateStr}`);
      toast.success('Attendance record reset successfully!');
      setIsSubmitted(false);
      setIsEditing(true);
      fetchAttendanceDates();
      fetchAttendance();
    } catch {
      toast.error('Failed to reset attendance record.');
    } finally {
      setDeletingAttendance(false);
    }
  };

  // Fetch dates with submitted attendance
  const fetchAttendanceDates = useCallback(async () => {
    try {
      const res = await api.get('/teacher/attendance-dates');
      setAttendanceDates(res.data);
    } catch {
      toast.error('Failed to load attendance dates.');
    }
  }, [toast]);

  // Fetch daily attendance record
  const fetchAttendance = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    setStudents([]);
    setIsEditing(false);
    setIsSubmitted(false);
    const dateStr = formatLocalDate(selectedDate);
    try {
      const res = await api.get(`/teacher/attendance?date=${dateStr}`);
      setStudents(res.data.students.map(student => ({ ...student, savedStatus: student.status })));
      setIsSubmitted(res.data.isSubmitted);
      setIsEditing(!res.data.isSubmitted); // If not submitted, default to edit mode
    } catch {
      setLoadFailed(true);
      toast.error('Failed to load student list.');
    } finally {
      setLoading(false);
    }
  }, [selectedDate, toast]);

  useEffect(() => {
    fetchAttendanceDates();
  }, [fetchAttendanceDates]);

  useEffect(() => {
    fetchAttendance();
  }, [fetchAttendance]);

  const setStatus = (id, status) => {
    setStudents(rows => rows.map(row => row._id === id ? { ...row, status } : row));
  };

  const isAllPresent = students.length > 0 && students.every(row => row.status === 'present');
  const handleToggleAll = () => {
    const status = isAllPresent ? 'absent' : 'present';
    setStudents(rows => rows.map(row => unmarked && row.status ? row : { ...row, status }));
  };

  const handleSaveAttendance = async () => {
    if (busy || !changes.length) return;
    setSubmitting(true);
    const dateStr = formatLocalDate(selectedDate);
    const records = changes.map(({ _id, status }) => ({ studentId: _id, status }));

    try {
      const { data } = await api.post('/teacher/attendance', { date: dateStr, records, sendAlerts });
      toast.success(data.queued ? 'Attendance saved. WhatsApp alerts queued: ' + data.queued : 'Attendance saved successfully!');
      setIsEditing(false);
      setIsSubmitted(true);
      fetchAttendanceDates();
      fetchAttendance();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save attendance.');
    } finally {
      setSubmitting(false);
    }
  };

  // ---------- Calendar Grid Generation ----------

  const handlePrevMonth = () => {
    setCurrentCalendarMonth(
      new Date(currentCalendarMonth.getFullYear(), currentCalendarMonth.getMonth() - 1, 1)
    );
  };

  const handleNextMonth = () => {
    setCurrentCalendarMonth(
      new Date(currentCalendarMonth.getFullYear(), currentCalendarMonth.getMonth() + 1, 1)
    );
  };

  const year = currentCalendarMonth.getFullYear();
  const month = currentCalendarMonth.getMonth();

  // First day of current calendar month
  const firstDayIndex = new Date(year, month, 1).getDay();

  // Total days in current calendar month
  const totalDays = new Date(year, month + 1, 0).getDate();

  // Total days in previous calendar month (for padding)
  const totalPrevDays = new Date(year, month, 0).getDate();

  const calendarDays = [];

  // Padding days from previous month
  for (let i = firstDayIndex - 1; i >= 0; i--) {
    const prevDate = new Date(year, month - 1, totalPrevDays - i);
    calendarDays.push({ date: prevDate, isCurrentMonth: false });
  }

  // Days in current month
  for (let i = 1; i <= totalDays; i++) {
    const currDate = new Date(year, month, i);
    calendarDays.push({ date: currDate, isCurrentMonth: true });
  }

  // Padding days from next month to fill grid
  const remainingCells = 42 - calendarDays.length;
  for (let i = 1; i <= remainingCells; i++) {
    const nextDate = new Date(year, month + 1, i);
    calendarDays.push({ date: nextDate, isCurrentMonth: false });
  }

  const monthName = currentCalendarMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' });

  const getInitials = (name) => {
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  const selectedDateFormatted = selectedDate.toLocaleDateString('en-PK', {
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const isTodaySelected = formatLocalDate(selectedDate) === formatLocalDate(new Date());

  return (
    <div className="min-h-screen bg-slate-50 flex w-full max-w-full overflow-x-hidden">
      {/* Sidebar Navigation */}
      <TeacherSidebar />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 teacher-content max-w-full">
        {/* Mobile Header */}
        <MobileHeader />

        {/* Desktop Top Header */}
        <header className="bg-white sticky top-0 z-30 w-full border-b border-slate-200 shadow-sm hidden lg:flex justify-between items-center px-6 h-16">
          <h2 className="text-lg font-bold text-slate-800">Attendance Management</h2>
          <PortalQuote />
        </header>

        {/* Content Canvas */}
        <main className="portal-content flex-1 p-4 sm:p-6 space-y-6 min-w-0">
          {/* Compact date strip keeps the roster directly below the controls. */}
          <section aria-label="Attendance date controls" className="bg-white border border-slate-200 rounded-xl shadow-sm px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2.5 bg-amber-50 text-amber-600 rounded-lg shrink-0"><Calendar className="w-5 h-5" /></div>
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Attendance date</p>
                <h1 className="text-sm sm:text-base font-bold text-slate-900">{selectedDateFormatted}
                  {isTodaySelected && <span className="ml-2 text-[10px] font-semibold text-amber-700 bg-amber-50 rounded-full px-2 py-0.5">Today</span>}
                </h1>
              </div>
            </div>
            {isEditing && (
              <fieldset disabled={busy} className="flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-700">
                <legend className="sr-only">Send WhatsApp messages after saving attendance?</legend>
                <span aria-hidden="true">Send WhatsApp messages?</span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                  {[true, false].map(value => (
                    <label key={String(value)} className="cursor-pointer">
                      <input type="radio" name="sendAlerts" className="peer sr-only" checked={sendAlerts === value}
                        onChange={() => setSendAlerts(value)} />
                      <span className={'block rounded-md px-4 py-1.5 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-500 ' +
                        (sendAlerts === value ? (value ? 'bg-emerald-700 text-white' : 'bg-slate-700 text-white') : 'text-slate-500')}>
                        {value ? 'Yes' : 'No'}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {isSubmitted && <>
                {!isEditing && !busy && <button onClick={() => setIsEditing(true)} className="flex items-center gap-1.5 px-3 py-2 border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-bold rounded-lg transition-colors"><Edit2 className="w-3.5 h-3.5" />Edit Attendance</button>}
                <button onClick={handleResetAttendance} disabled={busy} className="flex items-center gap-1.5 px-3 py-2 border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg transition-colors disabled:opacity-50">
                  {deletingAttendance ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}Reset Attendance
                </button>
              </>}
              <button type="button" disabled={busy} aria-haspopup="dialog" aria-controls="attendance-calendar" aria-expanded={calendarOpen}
                onClick={() => { setCurrentCalendarMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1)); setCalendarOpen(true); calendarRef.current.showModal(); }}
                className="flex items-center gap-2 px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors">
                <Calendar className="w-4 h-4" />Choose date
              </button>
            </div>
          </section>
          <dialog ref={calendarRef} id="attendance-calendar" aria-labelledby="attendance-calendar-heading"
            onClose={() => setCalendarOpen(false)} onClick={(event) => { if (event.target === event.currentTarget) calendarRef.current.close(); }}
            className="m-auto w-[min(360px,calc(100vw-32px))] max-h-[calc(100dvh-32px)] overflow-y-auto bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 backdrop:bg-slate-900/40 backdrop:backdrop-blur-sm modal-enter">
            <div className="flex items-center justify-between mb-4">
              <h2 id="attendance-calendar-heading" className="text-base font-bold text-slate-900">Choose attendance date</h2>
              <button aria-label="Close calendar" onClick={() => calendarRef.current.close()} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 transition-colors"><X className="w-5 h-5" /></button>
            </div>
              <div className="flex justify-between items-center mb-3">
                <button
                  aria-label="Previous month" onClick={handlePrevMonth}
                  className="p-1 hover:bg-slate-50 rounded-lg text-slate-500 transition-colors"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <h4 className="text-sm font-bold text-slate-700">{monthName}</h4>
                <button
                  aria-label="Next month" onClick={handleNextMonth}
                  className="p-1 hover:bg-slate-50 rounded-lg text-slate-500 transition-colors"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>

              {/* Day Labels */}
              <div className="grid grid-cols-7 gap-1 text-center mb-2">
                {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => (
                  <div key={day} className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                    {day}
                  </div>
                ))}
              </div>

              {/* Day cells */}
              <div className="grid grid-cols-7 gap-1 text-center text-sm font-medium">
                {calendarDays.map(({ date, isCurrentMonth }, index) => {
                  const dateStr = formatLocalDate(date);
                  const isSelected = formatLocalDate(selectedDate) === dateStr;
                  const hasAttendance = attendanceDates.includes(dateStr);
                  const isToday = formatLocalDate(new Date()) === dateStr;

                  return (
                    <button
                      key={index}
                      aria-label={date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                      aria-pressed={isSelected}
                      onClick={() => {
                        if (isSelected) return calendarRef.current.close();
                        if (changes.length && !window.confirm('Discard unsaved attendance changes and switch dates?')) return;
                        setSelectedDate(date);
                        calendarRef.current.close();
                        // Shift calendar view month if padding date clicked
                        if (!isCurrentMonth) {
                          setCurrentCalendarMonth(new Date(date.getFullYear(), date.getMonth(), 1));
                        }
                      }}
                      className={`relative aspect-square rounded-full flex flex-col items-center justify-center p-1 transition-all ${
                        !isCurrentMonth ? 'text-slate-300' : 'text-slate-700 hover:bg-slate-100'
                      } ${
                        isSelected
                          ? 'bg-amber-500 text-white font-bold hover:bg-amber-600 shadow-sm'
                          : isToday
                          ? 'border border-amber-500 text-amber-600 font-semibold'
                          : ''
                      }`}
                    >
                      <span>{date.getDate()}</span>
                      {hasAttendance && (
                        <span
                          className={`absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full ${
                            isSelected ? 'bg-white' : 'bg-emerald-500'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

          </dialog>

          {/* Student List Section */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3 bg-slate-50/50">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-bold text-slate-800">Student List</h3>
                <span className="bg-amber-50 text-amber-700 border border-amber-100 px-3 py-1 rounded-full text-xs font-semibold shadow-sm">
                  Total Class Students: {students.length}
                </span>
              </div>

              {/* Master Attendance Toggle */}
              <div className="flex items-center gap-3 bg-white px-3.5 py-1.5 rounded-lg border border-slate-200 shadow-xs">
                <span className="text-xs font-bold text-slate-700">
                  {isAllPresent ? 'All Present' : unmarked && unmarked < students.length ? 'Mark Remaining Present' : 'Mark All Present'}
                </span>
                <button
                  type="button"
                  disabled={!isEditing || busy || students.length === 0}
                  onClick={handleToggleAll}
                  aria-label={isAllPresent ? 'Mark all absent' : unmarked ? 'Mark remaining present' : 'Mark all present'}
                  title={isAllPresent ? 'Mark all absent' : unmarked ? 'Mark remaining present' : 'Mark all present'}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
                    isAllPresent ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      isAllPresent ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-w-full w-full">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-xs font-semibold uppercase tracking-wider">
                    <th className="hidden sm:table-cell px-6 py-3.5 w-12 text-center">#</th>
                    <th className="px-3 sm:px-6 py-3.5">Student Details</th>
                    <th className="px-2 sm:px-6 py-3.5 text-center sm:w-40">Status</th>
                    <th className="px-2 sm:px-6 py-3.5 text-right sm:w-72">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {loading ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-10">
                        <div className="flex items-center justify-center gap-2 text-slate-400">
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span>Loading student rosters...</span>
                        </div>
                      </td>
                    </tr>
                  ) : students.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-10 text-center text-slate-400 font-medium">
                        {loadFailed ? <button type="button" onClick={fetchAttendance} className="text-amber-700 underline">Retry loading attendance</button> : 'No students found.'}
                      </td>
                    </tr>
                  ) : (
                    students.map((student, index) => {
                      const isPresent = student.status === 'present';
                      const isLeave = student.status === 'leave';
                      const isUnmarked = !student.status;

                      return (
                        <tr key={student._id} className="hover:bg-slate-50/50 transition-colors">
                          <td className="hidden sm:table-cell px-6 py-3.5 text-center font-mono text-xs text-slate-400 font-bold">
                            {index + 1}
                          </td>
                          {/* Student Info */}
                          <td className="px-3 sm:px-6 py-3.5 break-words">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-full bg-amber-50 text-amber-700 hidden sm:flex items-center justify-center font-bold text-sm border border-amber-100">
                                {getInitials(student.name)}
                              </div>
                              <div>
                                <p className="font-semibold text-slate-800">{student.name}</p>
                                <p className="text-xs text-slate-500 font-mono mt-0.5">{student.rollNumber} / Class {Number(student.studentClass)}</p>
                              </div>
                            </div>
                          </td>

                          {/* Present/Absent Status Switch */}
                          <td className="px-2 sm:px-6 py-3.5 text-center">
                            <button
                              disabled={!isEditing || busy || isLeave}
                              aria-label={(isPresent ? 'Mark absent' : 'Mark present') + ' for ' + student.name}
                              onClick={() => setStatus(student._id, isPresent ? 'absent' : 'present')}
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
                                isLeave
                                  ? 'bg-blue-200'
                                  : isPresent
                                  ? 'bg-emerald-500'
                                  : 'bg-slate-200'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                  isPresent ? 'translate-x-5' : isUnmarked ? 'translate-x-2.5' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1">
                              {isUnmarked ? 'Not marked' : isLeave ? 'On Leave' : isPresent ? 'Present' : 'Absent'}
                            </span>
                          </td>

                          {/* Action Button */}
                          <td className="px-2 sm:px-6 py-3.5 text-right">
                            <div className="flex flex-col sm:flex-row justify-end gap-2 whitespace-nowrap">
                              <button
                                disabled={!isEditing || busy}
                                onClick={() => setStatus(student._id, isLeave ? (student.savedStatus === 'leave' ? 'present' : student.savedStatus) : 'leave')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                                  isLeave
                                    ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                                    : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                                } disabled:opacity-50 disabled:cursor-not-allowed`}
                              >
                                {isLeave ? 'Unmark Leave' : 'Mark on Leave'}
                              </button>
                              <button
                                type="button"
                                disabled={!isEditing || busy || !!student.savedStatus || isUnmarked}
                                aria-pressed={isUnmarked}
                                title={student.savedStatus ? 'Saved attendance can be corrected using the switch or Leave.' : 'Clear this unsaved mark'}
                                onClick={() => setStatus(student._id, null)}
                                className={'px-3 py-1.5 rounded-lg text-xs font-bold transition-all border disabled:cursor-not-allowed ' +
                                  (isUnmarked ? 'bg-slate-600 border-slate-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50')}
                              >
                                Not marked
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Submission Footer */}
            {isEditing && students.length > 0 && (
              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-4">
                <p className="w-full text-xs text-slate-600">
                  {sendAlerts
                    ? 'Saving automatically sends WhatsApp alerts for new absences to guardians who gave consent.'
                    : 'Saving will not send messages. You can select guardians manually afterward.'}
                </p>
                <span className="mr-auto text-xs text-slate-600" aria-live="polite">
                  {changes.length} changed / {unmarked} not marked
                </span>
                {(changes.length > 0 || isSubmitted) && (
                  <button type="button" disabled={busy} className="text-xs font-semibold text-slate-600" onClick={() => {
                    setStudents(rows => rows.map(row => ({ ...row, status: row.savedStatus })));
                    setIsEditing(!isSubmitted);
                  }}>Cancel</button>
                )}
                <button
                  onClick={handleSaveAttendance}
                  disabled={busy || !changes.length}
                  className="flex items-center gap-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-bold px-6 py-2.5 rounded-lg transition-colors shadow-sm"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Saving Attendance...
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Save Attendance
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
          {isSubmitted && !isEditing && !loading && (
            <GuardianAlerts key={formatLocalDate(selectedDate)} date={formatLocalDate(selectedDate)}
              sending={sending} setSending={setSending} disabled={deletingAttendance} />
          )}
        </main>
      </div>
    </div>
  );
}

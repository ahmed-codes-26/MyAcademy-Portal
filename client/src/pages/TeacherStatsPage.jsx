import PortalQuote from '../components/PortalQuote';
import { useState, useEffect } from 'react';
import TeacherSidebar from '../components/TeacherSidebar';
import MobileHeader from '../components/MobileHeader';
import api from '../api/axios';
import { useToast } from '../context/toast';
import { ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { Search, ShieldAlert, Loader2, CheckCircle2, XCircle, CalendarDays, Wallet } from 'lucide-react';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const YEARS = [2025, 2026, 2027, 2028];

const formatAttendanceDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

export default function TeacherStatsPage() {
  const currentDate = new Date();
  
  // Privacy toggle state

  // Single Student Stats State
  const [studentList, setStudentList] = useState([]);
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [statsMonth, setStatsMonth] = useState('all'); // 'all' or 0-11
  const [statsYear, setStatsYear] = useState(currentDate.getFullYear());
  const [studentResult, setStudentResult] = useState(null);
  const [loadingStudents, setLoadingStudents] = useState(true);
  const [studentListError, setStudentListError] = useState(false);

  // Class Overview Stats State
  const [studentClass, setStudentClass] = useState('');
  const classes = [...new Set(studentList.map(student => Number(student.studentClass)))].sort((a, b) => a - b);
  const [classMonth, setClassMonth] = useState(currentDate.getMonth()); // 0-11
  const [classYear, setClassYear] = useState(currentDate.getFullYear());
  const [classOverview, setClassOverview] = useState([]);
  const [loadingClass, setLoadingClass] = useState(true);
  const [classError, setClassError] = useState(false);

  const toast = useToast();

  const search = studentSearch.trim().toLowerCase();
  const filteredSearchStudents = studentList.filter((student) =>
    student.name.toLowerCase().includes(search) || student.rollNumber.toLowerCase().includes(search)
  );
  // Both the selector and profile always use a student from the visible results.
  const activeStudentId = filteredSearchStudents.some((student) => student._id === selectedStudentId)
    ? selectedStudentId : filteredSearchStudents[0]?._id || '';
  const requestKey = `${activeStudentId}:${statsMonth}:${statsYear}`;
  const currentResult = activeStudentId && studentResult?.key === requestKey ? studentResult : null;
  const studentStats = currentResult?.data;
  const loadingStudent = loadingStudents || Boolean(activeStudentId && !currentResult);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    api.getPages('/teacher/stats/students', { signal: controller.signal }).then((res) => {
      if (active) setStudentList(res.data);
    }).catch(() => {
      if (active) {
        setStudentListError(true);
        toast.error('Failed to load student list.');
      }
    }).finally(() => {
      if (active) setLoadingStudents(false);
    });
    return () => { active = false; controller.abort(); };
  }, [toast]);

  useEffect(() => {
    if (!activeStudentId) return;
    let active = true;
    const controller = new AbortController();
    const params = { studentId: activeStudentId };
    if (statsMonth !== 'all') Object.assign(params, { month: statsMonth, year: statsYear });
    api.get('/teacher/stats/overview', { params, signal: controller.signal }).then((res) => {
      if (active) setStudentResult({ key: requestKey, data: res.data });
    }).catch(() => {
      if (active) {
        setStudentResult({ key: requestKey, error: true });
        toast.error('Failed to calculate student statistics.');
      }
    });
    return () => { active = false; controller.abort(); };
  }, [activeStudentId, statsMonth, statsYear, requestKey, toast]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoadingClass(true);
    setClassError(false);
    const params = { month: classMonth, year: classYear };
    if (studentClass) params.studentClass = studentClass;
    api.get('/teacher/stats/class', { params, signal: controller.signal }).then((res) => {
      if (active) setClassOverview(res.data);
    }).catch(() => {
      if (active) {
        setClassOverview([]);
        setClassError(true);
        toast.error('Failed to load class statistics.');
      }
    }).finally(() => {
      if (active) setLoadingClass(false);
    });
    return () => { active = false; controller.abort(); };
  }, [classMonth, classYear, studentClass, toast]);

  // Setup donut chart data
  const pct = studentStats?.attendancePercentage ?? 0;
  const hasAttendanceRate = studentStats?.countedDays > 0;
  const chartData = [
    { name: 'Present', value: pct },
    { name: 'Absent', value: 100 - pct },
  ];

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
          <h2 className="text-lg font-bold text-slate-800">Attendance & Fee Stats</h2>
          <PortalQuote />
          
        </header>

        {/* Content Canvas */}
        <main className="portal-content flex-1 p-4 sm:p-6 space-y-8 min-w-0">
          
          {/* Section 1: Single Student Overview (Bento Grid) */}
          <section className="space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Student Attendance</h2>
            </div>

            {/* Selector Filters Row */}
            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_auto] items-end gap-4 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              
              {/* Searchable Dropdown for Student Selection */}
              <div className="w-full min-w-0 xl:col-span-2">
                <label htmlFor="stats-student-search" className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
                  Find a Student
                </label>
                <div className="flex flex-col gap-2">
                  <div className="student-search-field flex items-center gap-2.5 min-w-0 px-3 bg-slate-50 border border-slate-200 rounded-lg focus-within:border-amber-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-amber-500/10 transition-colors">
                    <Search aria-hidden="true" className="w-4 h-4 shrink-0 text-slate-400" />
                    <input
                      id="stats-student-search"
                      type="text"
                      placeholder="Search name or registration number"
                      value={studentSearch}
                      aria-label="Search students"
                      onChange={(e) => {
                        setStudentSearch(e.target.value);
                        setSelectedStudentId('');
                      }}
                      className="w-full min-w-0 py-2.5 bg-transparent text-sm text-slate-800 placeholder:text-slate-400 focus-visible:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="min-w-0">
                  <label htmlFor="stats-student-select" className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
                    Select Student
                  </label>
                  <select
                    id="stats-student-select"
                    aria-label="Select student"
                    value={activeStudentId}
                    disabled={filteredSearchStudents.length === 0}
                    onChange={(e) => setSelectedStudentId(e.target.value)}
                    className="appearance-none bg-white border border-slate-200 rounded-lg px-3 py-2.5 h-11 text-sm font-semibold text-slate-700 outline-none cursor-pointer w-full min-w-0 max-w-full whitespace-nowrap"
                  >
                    {filteredSearchStudents.length === 0 ? (
                      <option value="">No matches</option>
                    ) : (
                      filteredSearchStudents.map((s) => (
                        <option key={s._id} value={s._id} className="whitespace-nowrap">
                          {s.name} ({s.rollNumber})
                        </option>
                      ))
                    )}
                  </select>
              </div>

              {/* Month/Year Period Dropdowns */}
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,100px)] xl:grid-cols-[180px_100px] items-end gap-3">
                <div className="min-w-0">
                  <label htmlFor="stats-month-filter" className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
                    Month Filter
                  </label>
                  <select
                    id="stats-month-filter"
                    value={statsMonth}
                    onChange={(e) => setStatsMonth(e.target.value)}
                    className="appearance-none bg-white hover:bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 h-11 w-full min-w-0 text-sm font-semibold text-slate-700 outline-none cursor-pointer transition-colors"
                  >
                    <option value="all">All Time History</option>
                    {MONTHS.map((m, idx) => (
                      <option key={idx} value={idx}>{m}</option>
                    ))}
                  </select>
                </div>

                {statsMonth !== 'all' && (
                  <div className="min-w-0">
                    <label htmlFor="stats-year-filter" className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
                      Year
                    </label>
                    <select
                      id="stats-year-filter"
                      value={statsYear}
                      onChange={(e) => setStatsYear(Number(e.target.value))}
                      className="appearance-none bg-white hover:bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 h-11 w-full min-w-0 text-sm font-semibold text-slate-700 outline-none cursor-pointer transition-colors"
                    >
                      {YEARS.map((y) => (
                        <option key={y} value={y}>{y}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Bento Grid */}
            {loadingStudent ? (
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-12 flex items-center justify-center gap-2 text-slate-400">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span>Recalculating profile stats...</span>
              </div>
            ) : currentResult?.error || studentListError ? (
              <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-center text-rose-700">
                Could not load student statistics. Please refresh to try again.
              </div>
            ) : studentStats?.notEnrolledYet ? (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-8 flex flex-col items-center justify-center text-center gap-2">
                <ShieldAlert className="w-10 h-10 text-amber-500" />
                <h3 className="font-bold text-slate-800">Not Enrolled Yet</h3>
                <p className="text-sm text-slate-500 max-w-md">
                  This student's enrollment date occurs after the selected period. In accordance with school rules, their statistics are locked.
                </p>
              </div>
            ) : studentStats ? (
              <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                <p className="md:col-span-4 text-sm font-semibold text-slate-700">
                  Attendance for {studentStats.studentName}
                </p>
                
                {/* Large Card 1: Attendance Percentage Donut Chart */}
                <div className="md:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col items-center justify-center min-h-[220px]">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 text-center w-full mb-4">
                    Total Attendance Rate ({statsMonth === 'all' ? 'All Time' : `${MONTHS[statsMonth]} ${statsYear}`})
                  </h3>
                  <div className="relative w-36 h-36">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={chartData}
                          innerRadius={50}
                          outerRadius={65}
                          paddingAngle={0}
                          dataKey="value"
                          startAngle={90}
                          endAngle={-270}
                        >
                          <Cell fill={pct >= 75 ? '#f59e0b' : '#ef4444'} />
                          <Cell fill="#f1f5f9" />
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-3xl font-extrabold text-slate-800 leading-none">{hasAttendanceRate ? `${pct}%` : '—'}</span>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-slate-500 text-center">
                    {hasAttendanceRate
                      ? `${studentStats.totalPresents} present / ${studentStats.countedDays} counted days`
                      : 'No attendance rate yet.'}
                    <span className="block mt-1">Leave and unmarked days are excluded.</span>
                  </p>
                </div>

                <div className="md:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 p-5">
                  <h3 className="text-sm font-bold text-slate-800 mb-3">Attendance summary</h3>
                  <dl className="divide-y divide-slate-100">
                    <div className="flex justify-between items-center py-3"><dt className="flex items-center gap-2.5 text-sm font-semibold text-emerald-700"><span className="rounded-lg bg-emerald-50 p-2"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /></span>Present</dt><dd className="text-xl font-bold text-slate-800">{studentStats.totalPresents}</dd></div>
                    <div className="flex justify-between items-center py-3"><dt className="flex items-center gap-2.5 text-sm font-semibold text-red-700"><span className="rounded-lg bg-red-50 p-2"><XCircle className="h-4 w-4" aria-hidden="true" /></span>Absent</dt><dd className="text-xl font-bold text-slate-800">{studentStats.totalAbsents}</dd></div>
                    <div className="flex justify-between items-center py-3"><dt className="flex items-center gap-2.5 text-sm font-semibold text-yellow-800"><span className="rounded-lg bg-yellow-50 p-2"><CalendarDays className="h-4 w-4" aria-hidden="true" /></span>On leave</dt><dd className="text-xl font-bold text-slate-800">{studentStats.totalLeaves}</dd></div>
                  </dl>
                </div>

                {studentStats.feeStatus !== undefined && <div className="md:col-span-4 bg-white rounded-xl shadow-sm border border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                  <span className="flex items-center gap-2.5 text-sm font-semibold text-slate-600"><span className="rounded-lg bg-slate-100 p-2"><Wallet className="h-4 w-4 text-slate-500" aria-hidden="true" /></span>
                    Fee Status ({statsMonth === 'all' ? MONTHS[currentDate.getMonth()] : MONTHS[statsMonth]} {statsMonth === 'all' ? currentDate.getFullYear() : statsYear})
                  </span>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold tracking-wide uppercase ${
                      studentStats.feeStatus === 'submitted'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {studentStats.feeState || 'Pending'}
                  </span>
                </div>}

                <div className="md:col-span-4 bg-white rounded-xl shadow-sm border border-slate-200 p-5">
                  <h3 className="text-sm font-bold text-slate-800 mb-3">Absences & leaves</h3>
                  <div className="flex flex-wrap gap-4 text-xs font-semibold mb-4"><span className="text-red-700">Absent ({studentStats.totalAbsents})</span><span className="text-yellow-800">Leave ({studentStats.totalLeaves})</span></div>
                  {(studentStats.absentDates?.length || studentStats.leaveDates?.length) ? (
                    <ul className="flex flex-wrap gap-2 max-h-64 overflow-y-auto" aria-label="Absent and leave dates">
                      {[
                        ...(studentStats.absentDates || []).map((date) => ({ date, label: 'Absent', color: 'bg-red-50 text-red-700 border-red-200' })),
                        ...(studentStats.leaveDates || []).map((date) => ({ date, label: 'Leave', color: 'bg-yellow-50 text-yellow-800 border-yellow-200' })),
                      ].sort((a, b) => b.date.localeCompare(a.date)).map(({ date, label, color }) => (
                        <li key={date + label} className={'flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold ' + color}>
                          <time dateTime={date}>{formatAttendanceDate(date)}</time><span>{label}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-sm text-slate-400">No absences or leaves recorded in this period.</p>}
                </div>

              </div>
            ) : (
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 text-center text-slate-400">
                {studentSearch.trim() ? 'No students match your search.' : 'No students assigned yet.'}
              </div>
            )}
          </section>

          {/* Section 2: Class Overview Table */}
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Class overview</h2>
              
              {/* Dropdown Filters for Class Table */}
              <div className="flex flex-wrap items-center gap-2.5 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-sm self-start sm:self-auto">
                <select aria-label="Filter overview by class" value={studentClass} onChange={event => setStudentClass(event.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-md px-2 py-1 text-xs font-bold text-slate-700">
                  <option value="">All classes</option>
                  {classes.map(grade => <option key={grade} value={grade}>Class {grade}</option>)}
                </select>
                <select
                  aria-label="Overview month"
                  value={classMonth}
                  onChange={(e) => setClassMonth(Number(e.target.value))}
                  className="appearance-none bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-2 py-1 text-xs font-bold text-slate-700 outline-none cursor-pointer transition-colors"
                >
                  {MONTHS.map((m, idx) => (
                    <option key={idx} value={idx}>{m}</option>
                  ))}
                </select>
                <select
                  aria-label="Overview year"
                  value={classYear}
                  onChange={(e) => setClassYear(Number(e.target.value))}
                  className="appearance-none bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-2 py-1 text-xs font-bold text-slate-700 outline-none cursor-pointer transition-colors"
                >
                  {YEARS.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Class Data Table */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="overflow-x-auto max-w-full w-full">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-xs font-semibold uppercase tracking-wider">
                      <th className="px-6 py-4 w-12 text-center">#</th>
                      <th className="px-6 py-4">Student Name</th>
                      <th className="px-6 py-4">Registration No.</th>
                      <th className="px-6 py-4">Attendance %</th>
                      <th className="px-6 py-4 w-40">Fee Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {loadingClass ? (
                      <tr>
                        <td colSpan={5} className="px-6 py-12">
                          <div className="flex items-center justify-center gap-2 text-slate-400">
                            <Loader2 className="w-5 h-5 animate-spin" />
                            <span>Loading class stats...</span>
                          </div>
                        </td>
                      </tr>
                    ) : classError ? (
                      <tr>
                        <td colSpan={5} className="px-6 py-12 text-center text-rose-600">
                          Could not load class statistics. Please refresh to try again.
                        </td>
                      </tr>
                    ) : classOverview.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-6 py-12 text-center text-slate-400 font-medium">
                          No students enrolled prior to or during {MONTHS[classMonth]} {classYear}.
                        </td>
                      </tr>
                    ) : (
                      classOverview.map((student, index) => {
                        const isPaid = student.feeStatus === 'submitted';
                        const attPct = student.attendancePercentage;

                        return (
                          <tr key={student._id} className="hover:bg-slate-50/50 transition-colors">
                            <td className="px-6 py-4 text-center font-mono text-xs text-slate-400 font-bold">
                              {index + 1}
                            </td>
                            <td className="px-6 py-4 font-semibold text-slate-800">
                              {student.name}
                              <span className="block text-xs font-normal text-slate-500">Class {Number(student.studentClass)}</span>
                            </td>
                            <td className="px-6 py-4 text-slate-500 font-mono">
                              {student.rollNumber}
                            </td>
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3">
                                <span className="min-w-8 font-bold text-slate-700" title={student.countedDays ? 'Presents / (presents + absents). Leave excluded.' : 'No present or absent records in this period.'}>
                                  {student.countedDays ? `${attPct}%` : '—'}
                                </span>
                                <div className="w-28 h-2 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all duration-300 ${
                                      attPct >= 75 ? 'bg-amber-500' : 'bg-rose-500'
                                    }`}
                                    style={{ width: `${attPct}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <span
                                className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold ${
                                  isPaid
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                                    : 'bg-rose-50 text-rose-700 border border-rose-100'
                                }`}
                              >
                                {student.feeState || (student.feeStatus ? 'Pending' : '—')}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

        </main>
      </div>
    </div>
  );
}

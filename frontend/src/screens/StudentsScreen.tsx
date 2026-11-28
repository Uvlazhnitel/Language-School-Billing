import { StudentWorkspace } from "../components/StudentWorkspace";
import { StudentFormModal } from "../components/modals/StudentFormModal";
import type { EnrollmentDTO } from "../lib/enrollments";
import type { StudentDTO, StudentDuplicateCheckResult } from "../lib/students";
import type { CourseDTO } from "../lib/courses";
import type {
  StudentOnboardingEnrollmentRow,
  StudentOnboardingEnrollmentRowPatch,
} from "../lib/studentOnboarding";
type StudentsScreenProps = React.ComponentProps<typeof StudentWorkspace> & {
  payerRoleLabel: (role: string) => string;
  showList: boolean;
  studentModalOpen: boolean;
  editingStudent: boolean;
  sfName: string;
  sfPersonalCode: string;
  sfPhone: string;
  sfEmail: string;
  sfNote: string;
  sfIsMinor: boolean;
  sfPayerName: string;
  sfPayerRole: string;
  studentDuplicateCheckResult: StudentDuplicateCheckResult | null;
  payerRoleOptions: readonly string[];
  allCourses: CourseDTO[];
  onboardingRows: StudentOnboardingEnrollmentRow[];
  onSfNameChange: (value: string) => void;
  onSfPersonalCodeChange: (value: string) => void;
  onSfPhoneChange: (value: string) => void;
  onSfEmailChange: (value: string) => void;
  onSfNoteChange: (value: string) => void;
  onSfIsMinorChange: (value: boolean) => void;
  onSfPayerNameChange: (value: string) => void;
  onSfPayerRoleChange: (value: string) => void;
  onAddOnboardingRow: () => void;
  onRemoveOnboardingRow: (rowId: number) => void;
  onOnboardingCourseChange: (rowId: number, courseId: number) => void;
  onOnboardingModeChange: (rowId: number, value: EnrollmentDTO["billingMode"]) => void;
  onOnboardingRowChange: (rowId: number, patch: StudentOnboardingEnrollmentRowPatch) => void;
  onSaveStudent: () => void;
  onSaveStudentAndAddAnother: () => void;
  onOpenExistingDuplicateStudent: (studentId: number) => void;
  onEnrollExistingDuplicateStudent: (student: StudentDTO) => void;
  onCreateStudentAnyway: () => void;
  onCloseStudentModal: () => void;
};

export function StudentsScreen({
  payerRoleLabel,
  showList,
  studentModalOpen,
  editingStudent,
  sfName,
  sfPersonalCode,
  sfPhone,
  sfEmail,
  sfNote,
  sfIsMinor,
  sfPayerName,
  sfPayerRole,
  studentDuplicateCheckResult,
  payerRoleOptions,
  allCourses,
  onboardingRows,
  onSfNameChange,
  onSfPersonalCodeChange,
  onSfPhoneChange,
  onSfEmailChange,
  onSfNoteChange,
  onSfIsMinorChange,
  onSfPayerNameChange,
  onSfPayerRoleChange,
  onAddOnboardingRow,
  onRemoveOnboardingRow,
  onOnboardingCourseChange,
  onOnboardingModeChange,
  onOnboardingRowChange,
  onSaveStudent,
  onSaveStudentAndAddAnother,
  onOpenExistingDuplicateStudent,
  onEnrollExistingDuplicateStudent,
  onCreateStudentAnyway,
  onCloseStudentModal,
  t,
  ...workspaceProps
}: StudentsScreenProps) {
  return (
    <>
      {showList && <StudentWorkspace {...workspaceProps} t={t} />}
      {studentModalOpen && (
        <StudentFormModal
          editing={editingStudent}
          name={sfName}
          personalCode={sfPersonalCode}
          phone={sfPhone}
          email={sfEmail}
          note={sfNote}
          isMinor={sfIsMinor}
          payerName={sfPayerName}
          payerRole={sfPayerRole}
          payerRoleOptions={payerRoleOptions}
          payerRoleLabel={payerRoleLabel}
          allCourses={allCourses}
          enrollmentRows={onboardingRows}
          formatEUR={workspaceProps.formatEUR}
          onNameChange={onSfNameChange}
          onPersonalCodeChange={onSfPersonalCodeChange}
          onPhoneChange={onSfPhoneChange}
          onEmailChange={onSfEmailChange}
          onNoteChange={onSfNoteChange}
          onIsMinorChange={onSfIsMinorChange}
          onPayerNameChange={onSfPayerNameChange}
          onPayerRoleChange={onSfPayerRoleChange}
          onAddEnrollmentRow={onAddOnboardingRow}
          onRemoveEnrollmentRow={onRemoveOnboardingRow}
          onEnrollmentCourseChange={onOnboardingCourseChange}
          onEnrollmentModeChange={onOnboardingModeChange}
          onEnrollmentRowChange={onOnboardingRowChange}
          onSave={onSaveStudent}
          onSaveAndAddAnother={onSaveStudentAndAddAnother}
          onCancel={onCloseStudentModal}
          duplicateCheckResult={studentDuplicateCheckResult}
          onOpenExistingStudent={onOpenExistingDuplicateStudent}
          onEnrollExistingStudent={onEnrollExistingDuplicateStudent}
          onCreateAnyway={onCreateStudentAnyway}
          t={t}
        />
      )}
    </>
  );
}

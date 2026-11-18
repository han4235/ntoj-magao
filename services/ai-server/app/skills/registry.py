from app.skills.python_teaching_import import PythonWorkImport, PythonTurtleImport
from app.skills.mock_pack import MockPackSkill
from app.skills.pdf_to_packs import PdfToPacks
from app.skills.problem_sample_regen import ProblemSampleRegenSkill
from app.skills.problem_solution import ProblemSolutionSkill
from app.skills.scratch_course_script import ScratchCourseScriptSkill
from app.skills.scratch_sample_regen import ScratchSampleRegenSkill
from app.skills.scratch_work_import import ScratchProgramImport, ScratchWorkImport

SKILLS = {
    s.name: s()
    for s in (PythonWorkImport, PythonTurtleImport, ScratchWorkImport, ScratchProgramImport, MockPackSkill, PdfToPacks, ProblemSampleRegenSkill, ScratchSampleRegenSkill, ProblemSolutionSkill, ScratchCourseScriptSkill)
}



def get_skill(name: str):
    skill = SKILLS.get(name)
    if not skill:
        raise KeyError(name)
    return skill

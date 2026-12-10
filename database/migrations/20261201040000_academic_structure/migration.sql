CREATE TABLE "Branch" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "departmentId" TEXT NOT NULL REFERENCES "Department"("id") ON UPDATE CASCADE);
CREATE UNIQUE INDEX "Branch_departmentId_name_key" ON "Branch"("departmentId", "name");
CREATE TABLE "AcademicSection" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "semester" TEXT NOT NULL, "branchId" TEXT NOT NULL REFERENCES "Branch"("id") ON UPDATE CASCADE);
CREATE UNIQUE INDEX "AcademicSection_branchId_semester_name_key" ON "AcademicSection"("branchId", "semester", "name");

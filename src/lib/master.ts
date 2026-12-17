// SWELECT standard schedule for every new project: the Viruksha section structure.
//   9 sections, 170 activities, plus an optional PO section (5 activities) placed first when switched on.
// Line format: "Activity name|planned duration (working days)|start day|finish day[|M][|links]"
//   - start / finish day: calendar days from the project start (the shape of the Viruksha plan).
//   - M marks a milestone; links (optional) are local activity numbers this one follows.
// Logic links (for forecasting and the critical path) are derived from the dates: each activity follows the
// latest-finishing earlier activity of its section that ends on or before it starts.
import type { Department } from './types';
import { LEGACY_BY_ID } from './legacyMaster';

export interface MasterActivity {
  sNo: number;
  activityId: string;
  name: string;
  section: string;
  sectionCode: string;
  department: Department;
  duration: number;
  isMilestone: boolean;
  predecessors: string[];
  /** Calendar days from the project start (without the PO section). */
  startDay: number;
  finishDay: number;
  /** Part of the optional PO section. */
  optional: boolean;
}

interface SectionDef {
  code: string;
  name: string;
  dept: Department;
  optional?: boolean;
  items: string[];
}

/**
 * The optional PO section ("Project Initiation & Planning", 14 activities): when switched on it becomes
 * section 1 and everything else starts after it.
 */
export const PO_SECTION = 'Project Initiation & Planning';
export const PO_CODE = 'PO';

const SECTION_DEFS: SectionDef[] = [
  {
    code: 'PO', name: PO_SECTION, dept: 'PLAN', optional: true,
    // 6th field: logic links to earlier activities of this section (local numbers).
    items: [
      'Project kick-off & charter approval|3|0|2||',
      'Project team mobilisation & RACI matrix|4|3|6||1',
      'Master schedule (L1/L2) baseline preparation|7|7|13||2',
      'Budget & cost baseline approval|5|7|11||2',
      'Risk register & HSE plan|5|14|18||3',
      'Quality assurance plan (QAP) approval|5|14|18||3',
      'Procurement strategy & vendor long-list|6|12|17||4',
      'Contract packaging & tender strategy|5|18|22||7',
      'Statutory compliance matrix|4|14|17||3',
      'Financial closure documentation|10|12|21||4',
      'PMIS & document control setup|4|7|10||2',
      'Stakeholder & community engagement plan|4|18|21||9',
      'Progress reporting & MIS framework|3|11|13||11',
      'Planning baseline sign-off|0|22|22|M|5,6,8,10,12,13',
    ],
  },
  {
    code: 'LSD', name: 'LAND AND SITE DEVELOPMENT', dept: 'LAND',
    items: [
      'Land identification|5|0|6',
      'Land survey|2|6|8',
      'Land legal diligence|15|8|28',
      'Land registration|5|28|34',
      'Land possession|5|35|41',
      'Boundary & Contour Survey|0|35|38|M',
      'Soil & ERT, Geological Test|5|38|44',
      'Land grading/development|5|35|41',
      'Pull out/Lateral displacement test|8|41|51',
    ],
  },
  {
    code: 'EDD', name: 'ENGINEERING, DESIGN AND DRAWINGS', dept: 'ENG',
    items: [
      'Packaging philosophy|2|38|41',
      'Finalisation of the concept|1|35|36',
      'RFQ for the procurement|2|36|38',
      'MDA list|7|3|11',
      'MDL (Master drawing list)|7|3|11',
      'MODULE MOUNTING STRUCTURE GA DRG|5|38|44',
      'PEG MARKING (PILE DRILLING) LAYOUT|2|38|41',
      'BOUNDARY FENCING GA DRAWING|5|38|44',
      'CONTROL ROOM GA & CONSTRUCTION LAYOUT|2|38|41',
      'CONTROL ROOM FOUNDATION DETAILS|2|38|41',
      'TRANSFORMER FOUNDATION GA DRAWING|5|38|44',
      'TRANSFORMER AND METERING YARD FENCING DETAILS|5|38|44',
      'BACKUP DG FOUNDATION GA DRAWING|5|38|44',
      'SPV PLANT LAYOUT|5|38|44',
      'AC SINGLE LINE DIAGRAM|5|36|42',
      'DC SINGLE LINE DIAGRAM|5|36|42',
      'AUX.POWER SUPPLY SLD|5|36|42',
      'SPV PLANT LAYOUT WITH INVERTER GROUPING|2|36|38',
      'SPV PLANT LAYOUT WITH EARTHING POSITION|2|36|38',
      'SPV PLANT LAYOUT WITH LIGHTNING ARRESTER POSITION|5|36|42',
      'SWITCH YARD LAYOUT|5|38|45',
      'ELECTRICAL EQUIPMENT LAYOUT|5|36|42',
      'AC SIDE EARTHING LAYOUT|5|36|42',
      'DC/LT CABLE TRENCH CROSS SECTION DRAWING|5|36|42',
      'SECURITY ROOM GA DRAWING|5|38|45',
      'REST ROOM GA DRAWING|5|38|45',
      'MAIN GATE & WICKET GA DRAWING|5|38|45',
      'CCTV SLD DRAWINGS|5|36|42',
      'SCADA SLD DRAWINGS|5|36|42',
      'MODULE CLEANING SYSTEM|5|38|45',
      'SOFTENER PLANT GA DRAWING|5|38|44',
    ],
  },
  {
    code: 'PRM', name: 'PROCUREMENT & MATERIALS', dept: 'PRO',
    items: [
      'Release of RFP|5|3|9',
      'PV MODULES|11|38|58',
      'MMS Column Post Delivery|7|38|44',
      'MMS Purlin, Rafter, Side Bracing, Front Bracing|7|38|58',
      'SS-304, HDG-Fasteners|7|38|58',
      'String Combiner Box|7|38|69',
      'SCB Mounting Frame with Accessories -As per Drawing|7|38|58',
      '5 KVA Aux Transformer & Main LT Panel|7|38|69',
      'RPDB, LDB, CRITICAL LOAD DB|7|38|69',
      'Str to Str Earthing Interlooping - 1Cx 16 Sqmm|7|38|58',
      'CENTRAL INVERTER|7|38|90',
      'INVERTER DUTY Transformer|10|38|90',
      'Field HT Panel|7|38|90',
      'DC CABLE - 1.9KV/1500V,1C x 240 Sqmm Al.Arm cable|7|38|90',
      'DC Cable 6 Sq.mm|7|38|58',
      'Al BBT|5|93|104',
      'Computer|7|38|58',
      'SCADA Data-logger with Accessories|7|38|58',
      'HT Cable 3Cx300Sqmm|7|38|58',
      'DC Side supply -MC4 Connector|7|38|58',
      'Cable Tray (150 X 75 mm x 1.2 mm) Perforated Cable Tray with mounting accessories|7|38|58',
      '45 Watts LED Street Lights|7|38|58',
      'LT Cable|7|38|58',
      'Digilog Modem|7|38|58',
      'Energy Meter|7|38|58',
      'SLDC RTU with Accessories|7|38|58',
      '28MM CONDUIT PA 06|7|38|58',
      'uPVC Conduit-50mm Dia|7|38|58',
      'Communication SPD|7|38|58',
      'DWC Conduit-50mm Dia (UV Stablized)|7|38|58',
      'Coupler for 1.5 Inch uPVC (Water Proof)|7|38|58',
      'T- JOINT -(Water Proof) - 1.5 Inch uPVC Pipe|7|38|58',
      'L BEND (1.5 Inch PVC) --(Water Proof)|7|38|58',
      'DWC ELBOW-50mm Dia (Between String and UPVC Conduit)|7|38|58',
      'Earthing materials|7|38|58',
      'ESE LA & Convectional LA|7|38|58',
      'Communication Cable LAPP|7|38|58',
      '1 Inch HDPE Pipes ( For Communication Cable)|7|38|58',
      'UPS|15|38|58',
      'Panel Cleaning Materials|7|38|58',
    ],
  },
  {
    code: 'SOP', name: 'SERVICES AND ORDER PLACEMENT', dept: 'PRO',
    items: [
      'RFQ for services|3|11|16',
      'Evaluation of offer|2|11|14',
      'Order placement|1|15|16',
      'NTP for each project|3|11|16',
      'Material delivery at site based on NTP|58|4|79',
    ],
  },
  {
    code: 'CSE', name: 'CIVIL AND SITE EXECUTION', dept: 'SITE',
    items: [
      'RCC Control Room (MCR)|25|41|106',
      'Main Gate & Wicket gate|25|41|73',
      'Pheriperal Fencing|30|30|49',
      'Transformer Foundation|15|41|60',
      'Transformer Yard Fencing|20|41|66',
      'Rest Room|25|41|73',
      'WMM Road formation|10|66|79',
      'Security Room|25|41|73',
      'Panel Cleaning System|15|106|125',
      'Oil choke pit|15|41|60',
      'Peg marking|5|41|48',
      'DTH Drilling|8|42|55',
      'Column Post Concreting|7|43|52',
      'SCB colum post marking & drilling|1|41|42',
      'MMS Assembly|10|44|57',
      'Module mounting|10|48|66',
      'SCB Canopy station|2|50|52',
      'SCB fixing & Erection Work|2|42|44',
      '6 Sq.mm DC Cable laying|5|58|64',
      'DC side 240/300Sqmm laying Trench Excavation / refilling|7|52|62',
      '50 mm dia PVC/DWC Conduit laying|3|64|69',
      'MC4 Connector termination|5|69|74',
      'MMS interlooping Cable (2 x 1C x16 Sq.mm)|3|66|71',
      'AC Side Earthing|6|106|113',
      'Installation DC Side Earthing GI flat laying-25x6|7|52|62',
      'Switch Yard Foundation|5|59|65',
      'Switch Yard (Erection)|10|65|78',
      'Erection of ESE LA & Conventional LA|8|58|69',
      'HT Cable Laying|2|91|93',
      'Erection of 25 Watts Streets Lights|8|29|38',
      'Transformer (Erection)|2|90|92',
      'Street Cable Trench Excavation / refilling|4|23|29',
      'Inverter Erection|4|90|95',
      'Installation of Fencing - Metering Yard|7|78|87',
      'HT Panel (Erection)|1|90|91',
      'HT Terminations|1|94|95',
      'TRF to INVERTER side termination(BBT)|1|105|107',
      '50 x 6 GI flat earthing for INVERTER & PE GND|2|95|98',
      'Control room equpiment, cabling & Wiring|5|97|102',
    ],
  },
  {
    code: 'OHT', name: 'OHTL – OVERHEAD TRANSMISSION LINE', dept: 'TRN',
    items: [
      'Transmission line route identification|3|24|28',
      'NOC from Panchayat/PWD/WRD/NHAI/FOREST|30|28|66',
      'RFQ for OHTL|1|66|67',
      'Contractor finalisation|3|67|72',
      'ROUTE CLEAR|1|78|79',
      'POLE MARKING|1|79|80',
      'POLE SHIFTING|3|79|84',
      'Bay Side work at S/S|0|0|0|M',
      'BOREWELL FOR POLE|3|84|87',
      'POLE ERECTION|3|84|87',
      'CONDUCTOR STRINGING|3|87|91',
      'POLE COPING AND MUFFING|1|91|92',
      'DANGER BOARD & ACB FIXING|1|92|93',
    ],
  },
  {
    code: 'SAC', name: 'STATUTORY APPROVALS & CEIG INSPECTION', dept: 'LAND',
    items: [
      'Submission of applications|1|65|66',
      'Drawing Approval|10|66|79',
      'Submission of Work Completion Report|1|105|106',
      'Inspection Order|1|106|107',
      'CEIG Inspection Date|1|107|108',
      'Defects Report|1|108|109',
      'Rectification Report|1|109|111',
      'CEIGSafetyApproval|2|111|113',
    ],
  },
  {
    code: 'GRD', name: 'GRID CONNECTIVITY – TANGEDCO / NCES', dept: 'TRN',
    items: [
      'Load flow request to TANGEDCO/NCES in the name of the customer|5|41|48',
      'Payment of Registration Fee, Consultancy Fee and 50% SD|1|48|49',
      'Registration of the Project|2|49|51',
      'Field inspection study by NCES/TANGEDCO|4|51|56',
      'Forwarding of report from NCES/TANGEDCO to System Studies|2|56|59',
      'Forwarding of report from System Studies to NCES/Chennai|1|59|60',
      'NoC Clearance for the Project|3|60|64',
      'Load flow approval in the name of Swelect|1|64|65',
      'Payment of 100% SD by the customer|1|65|66',
      'Issue of Note of Record/No Objection Certificate in name of the customer by CE/NCES/Chennai|3|66|71',
      'Bay and Line Sharing Agreement between Companies|4|71|76',
      'Solar PV Plant readiness (for CEIG inspection)|1|107|108',
      'Submission of HT Line Diagram, Pole Schedule and Bay Work Completion Status to NCES Team|3|91|95',
      'Field Inspection by SE/NCES Office - TL verification and work completion status|1|95|97',
      'Receipt of Demand Note for payment of 10% Inspection Testing & Commissioning Charges for the Feeder|1|97|98',
      'Payment of 10% Inspection Testing & Commissioning Charges for the Feeder|1|98|99',
      'Field inspection by EE/O&M|0|99|99|M',
      'Field inspection Report by EE/O&M|1|99|100',
      'Work Completion Report from EDC|1|113|114',
      'Grid connectivity Approval for the project from SE EDC Office|1|114|115',
      'Second Completion Notice by SE Office|1|116|118',
    ],
  },
  {
    code: 'SYC', name: 'SYNCHRONIZATION AND COMMISSIONING', dept: 'COMM',
    items: [
      'Payment of EWA fee|1|116|118',
      'Signing of Energy Wheeling Agreement (EWA)|1|116|118',
      'Issue of Synchronization notice from SE EDC Office to field O&M team|1|116|118',
      'Inspection visit by NCES & MRT Team - Synchronization & Commissioning of the Plant|1|116|118',
    ],
  },
];

const pad = (n: number) => String(n).padStart(2, '0');

function build() {
  const activities: MasterActivity[] = [];
  for (const s of SECTION_DEFS) {
    const local: MasterActivity[] = [];
    s.items.forEach((line, i) => {
      const [name, dur, sd, fd, m, links] = line.split('|');
      const startDay = Number(sd);
      const finishDay = Math.max(startDay, Number(fd));
      // Follows the latest-finishing earlier activity of the same section that ends on or before this start.
      const before = local.filter((p) => p.finishDay <= startDay).sort((a, b) => a.finishDay - b.finishDay || a.sNo - b.sNo).pop();
      const a: MasterActivity = {
        sNo: 0,
        activityId: `${s.code}-${pad(i + 1)}`,
        name,
        section: s.name,
        sectionCode: s.code,
        department: s.dept,
        duration: m === 'M' ? 0 : Number(dur),
        isMilestone: m === 'M',
        predecessors: links !== undefined ? links.split(',').filter(Boolean).map((n) => `${s.code}-${pad(Number(n))}`) : before ? [before.activityId] : [],
        startDay,
        finishDay,
        optional: !!s.optional,
      };
      local.push(a);
    });
    activities.push(...local);
  }
  // The first Land activity follows the PO section when it is switched on (links to absent activities are ignored).
  const firstLand = activities.find((a) => a.sectionCode === 'LSD');
  if (firstLand) firstLand.predecessors = ['PO-14'];
  activities.forEach((a, i) => (a.sNo = i + 1));
  return { sections: SECTION_DEFS.map((s) => ({ code: s.code, name: s.name, department: s.dept, optional: !!s.optional })), activities };
}

const BUILT = build();
export const SECTIONS = BUILT.sections;
/** Section order: PO (when used) first, then the 9 standard sections. */
export const SECTION_NAMES = SECTIONS.map((s) => s.name);
/** Every template activity, PO section included (used to recognise imported rows). */
export const MASTER_ACTIVITIES = BUILT.activities;
export const MASTER_BY_ID = new Map(MASTER_ACTIVITIES.map((a) => [a.activityId, a]));
export const CUSTOM_SECTION = 'Custom / Project-Specific';
/** Calendar days the PO section occupies before Land and Site Development starts. */
export const PO_SPAN_DAYS = Math.max(...MASTER_ACTIVITIES.filter((a) => a.optional).map((a) => a.finishDay)) + 1;

/** The activities a new project gets, numbered 1..n: the 9 standard sections, with the PO section first when switched on. */
export function templateActivities(includePo: boolean): MasterActivity[] {
  const shift = includePo ? PO_SPAN_DAYS : 0;
  return MASTER_ACTIVITIES.filter((a) => includePo || !a.optional).map((a, i) => ({
    ...a,
    sNo: i + 1,
    startDay: a.optional ? a.startDay : a.startDay + shift,
    finishDay: a.optional ? a.finishDay : a.finishDay + shift,
  }));
}

export const STANDARD_COUNT = templateActivities(false).length;
export const PO_COUNT = MASTER_ACTIVITIES.filter((a) => a.optional).length;

/** Logic links for an activity: the standard template, else the earlier master list (older projects). */
/** True when the activity comes from the master (or legacy) schedule, whose logic links are known. */
export function hasCatalogLogic(activityId: string): boolean {
  return MASTER_BY_ID.has(activityId) || LEGACY_BY_ID.has(activityId);
}

export function predecessorsFor(activityId: string): string[] {
  return MASTER_BY_ID.get(activityId)?.predecessors ?? LEGACY_BY_ID.get(activityId)?.predecessors ?? [];
}

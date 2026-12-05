var TOUR = ['title', 'questions', 'hub', 'faces', 'narod', 'president', 'ofis', 'rada', 'committees', 'lawpath', 'readings', 'kabmin', 'roles', 'team', 'ministries', 'agencies',
  'local', 'localcouncil', 'localdistrict', 'localgov', 'special', 'cities', 'lviv', 'lviv2', 'lviv3', 'cu', 'ck', 'ct',
  'courts', 'courtpath', 'ksu', 'security', 'zsu', 'forces', 'anticor', 'carthagebg', 'carthage', 'law', 'indep', 'checks', 'acts', 'who', 'path',
  'case', 'caseans', 'ans1', 'ans2', 'ans3', 'ans4', 'ans5', 'ans6', 'ans7', 'ans8', 'ans9', 'quiz', 'final', 'credits'];
TOUR = TOUR.filter(function (i) { return ["case", "caseans", "ans1", "ans2", "ans3", "ans4", "ans5", "ans6", "ans7", "ans8", "ans9"].indexOf(i) < 0; });
TOUR.splice(TOUR.indexOf('quiz'), 0, 'sqhub', 'sq1', 'sq2', 'sq3', 'sq4', 'sq5', 'sq6', 'sq7', 'sq8', 'sq9');
var BLOCKS = {}, NOTES = {};

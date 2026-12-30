// Same synthetic fixture as tests/fit-fixture.cjs, saved as signed ZIP bytes.
// This function requires no key and uses no Apps Script services or network.
function selfTestDetails(){
  const bytes=[
    80,75,3,4,20,0,0,8,8,0,0,0,0,0,125,-97,-119,-96,
    -34,0,0,0,22,1,0,0,22,0,0,0,49,50,51,52,53,54,
    55,56,57,95,65,67,84,73,86,73,84,89,46,102,105,116,93,-113,
    -69,74,3,97,20,-124,-65,57,123,54,81,-16,-102,8,94,-80,-112,32,
    104,33,86,41,44,-29,5,23,-63,66,-125,-115,96,-29,27,-40,-37,-92,
    -8,-13,87,75,-80,-45,-62,7,-80,90,4,65,124,19,-63,74,-80,16,
    124,1,109,-36,-56,70,43,-117,41,102,62,24,102,-90,86,-34,-69,53,
    -63,-26,-2,-63,-55,89,-81,3,32,4,126,14,115,36,-33,30,-15,-66,
    -68,47,18,68,30,-77,-25,-53,65,-83,-8,92,-98,60,58,-18,110,-61,
    0,-107,22,4,59,-48,100,-94,-76,96,30,-21,30,-57,60,-114,123,-100,
    -106,-51,-56,-102,22,-26,-59,-126,104,123,-52,44,24,84,61,-81,-21,-94,
    82,-25,22,-18,-118,-106,82,-85,28,-104,56,-4,-121,-17,31,55,-108,-14,
    -121,-115,-101,60,102,95,-85,-30,98,-74,10,-32,-6,97,56,116,-3,46,
    -73,-124,-73,60,102,87,-89,70,-91,-34,-106,40,-98,-42,-108,-114,28,-20,
    66,3,47,45,-92,98,-47,-62,-110,-123,-124,-47,91,-10,-96,-123,100,-63,
    -59,-53,-57,15,80,75,1,2,20,0,20,0,0,8,8,0,0,0,
    0,0,125,-97,-119,-96,-34,0,0,0,22,1,0,0,22,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,0,0,49,50,51,52,
    53,54,55,56,57,95,65,67,84,73,86,73,84,89,46,102,105,116,
    80,75,5,6,0,0,0,0,1,0,1,0,68,0,0,0,18,1,
    0,0,0,0
  ];
  const fit=extractFit_(bytes), laps=decodeFitLaps_(fit);
  const steps=[{stepIndex:0,intensity:'ACTIVE',durationType:'DISTANCE',durationValue:800}];
  const act={id:'101',values:['','running',1600]};
  const sample=detailRows_(act,{activityId:101},[{steps}],laps);
  check_(sample.count===4 && sample.grouping==='verified' &&
    sample.lines.filter(x=>x.startsWith('G | ')).length===2 &&
    sample.lines.some(x=>x.startsWith('G | 1 | 1 | 1-2 | 800 | 152 | 190 | 172 | 182 | 3 | recovery | 0 | 70 | 75 |')),'SELFTEST_LAPS');
  const only=detailRows_(act,null,[{steps}],null);
  check_(only.grouping==='unknown' && !only.lines.some(l=>l.startsWith('G | ')),'SELFTEST_EVIDENCE');
  const bad=fit.slice();
  bad[bad.length-1]^=1;
  let rejected=false;
  try{decodeFitLaps_(bad);}catch(e){rejected=e.message==='SYNC_FIT_CRC';}
  check_(rejected,'SELFTEST_CRC');
  const result='SYNTHETIC_ONLY ZIP_FIT_OK LAPS_OK GROUPS_OK NO_PROOF_OK CRC_OK';
  console.log(result);
  return result;
}

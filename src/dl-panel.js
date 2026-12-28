"use strict";
if(window.opener && window.opener.location.origin===location.origin){
  window.opener.mountLearningPanel(location.search.slice(1),window);
}

/* Asks for the delivery while the page's scripts are still loading. src/hooks/useTracking.ts takes the answer. */
(function () {
  var url = '/api/public/track/' + window.location.pathname.split('/')[2];
  var answer = fetch(url);
  answer.catch(function () {});
  window.homerTracking = { url: url, answer: answer };
})();

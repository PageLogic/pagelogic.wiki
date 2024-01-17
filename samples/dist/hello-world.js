/* pagelogic-generated */
window.pagelogic.init({
  id: 0,
  name: 'page',
  children: [
    {
      id: 1,
      name: 'head'
    },
    {
      id: 2,
      name: 'body',
      children: [{
          id: 3,
          values: {
            count: {
              exp: function () {
                return 0;
              }
            },
            on$click: {
              exp: function () {
                return () => this.count++;
              }
            },
            text$0: {
              exp: function () {
                return this.count;
              },
              refs: [function () {
                  return this.$value('count');
                }]
            }
          }
        }]
    }
  ]
});
window.page = window.pagelogic
